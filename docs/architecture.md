# System Architecture and Workflows

This document outlines the architecture, component interactions, and sequential workflows of the Tamper-Proof Online Examination Result Management System, including the Examiner role and Revaluation governance workflow.

## High-Level System Architecture

```mermaid
graph TB
    subgraph Client Tier
        UI[React 18 Single Page Application]
        MM[MetaMask Browser Extension]
    end

    subgraph Authentication Backend
        API[Express 4.x Auth & Notification API]
        DB[(SQLite auth.db)]
        MAIL[Nodemailer SMTP Service]
        LISTENER[Blockchain Event Listener & Catch-Up Sync]
    end

    subgraph Blockchain Tier
        Node[Ethereum JSON-RPC Node / Hardhat Network]
        SC[ExamResultRegistry Smart Contract]
    end

    UI -->|1. On-Chain Registration Transaction| SC
    UI -->|2. POST /api/admin/invitations| API
    API -->|3. Verify User Active On-Chain| SC
    API -->|4. Store SHA-256 Token Hash & Email| DB
    API -->|5. Dispatch Plain-Text Email with Fragment Link| MAIL
    MAIL -->|6. Deliver Email to User| User[Admin / Faculty / Examiner / Student]
    User -->|7. Open /activate#token=...| UI
    UI -->|8. Request personal_sign| MM
    MM -->|9. Sign Nonce Challenge| UI
    UI -->|10. POST /api/auth/activate/complete| API
    API -->|11. Verify Wallet Match & Store Hash| DB

    UI -->|Login with ID + Password| API
    API -->|Verify Signature & Token Version| SC
    API -->|Issue 1-Hour Role-Aware JWT| UI
    UI -->|Direct Result Publishing & Corrections| SC
    UI -->|Revaluation Submission & Governance| SC
    UI -->|Public Verification without Login| SC

    SC -->|Emit Revaluation Events| LISTENER
    LISTENER -->|Sync Block Checkpoint & Deduplicate| DB
    LISTENER -->|Insert Notifications| DB
    LISTENER -->|Send Privacy-Compliant Email| MAIL
    UI -->|GET /api/notifications| API
```

## Revaluation State Machine Architecture

The revaluation subsystem operates as an on-chain finite state machine governed by the smart contract, ensuring immutable chain-of-custody logging:

```
[Student: requestRevaluation]
              │
              ▼
         Submitted ────────────── (Student: withdrawRevaluation) ──────────────► Withdrawn
              │
              ├── (Examiner: screenRevaluation, accept=false) ────────────────► Rejected
              │
              ▼ (Examiner: screenRevaluation, accept=true)
         WithFaculty
              │
              ▼ (Faculty: submitFacultyReview)
        FacultyReviewed ◄──────── (Examiner: returnToFaculty, max 1) ──────────┐
              │                                                                │
              ├────────────────────────────────────────────────────────────────┘
              │
              ├── (Examiner: finalizeRevaluation, approve=false) ─────────────► Upheld
              │
              ▼ (Examiner: finalizeRevaluation, approve=true)
          Approved (Appends New Result Version)
```

### State Machine Transition Rules

1. **Submitted**: Initiated by an active student within `revaluationWindowDays` (default 7 days, configurable between 1 and 30 days) of result publication. Emits `RevaluationRequested`.
2. **Withdrawn**: Transitioned by the student owner while the request remains in `Submitted` status. Emits `RevaluationWithdrawn`.
3. **Rejected**: Transitioned by an active examiner assigned to the student's class during initial screening with a mandatory note (10 to 200 characters). Emits `RevaluationScreened`.
4. **WithFaculty**: Transitioned by an assigned examiner upon accepting the request and delegating it to an active faculty member assigned to the student's class. Emits `RevaluationScreened`.
5. **FacultyReviewed**: Transitioned by the assigned faculty member following academic evaluation. If changes are recommended, proposed marks must differ from current marks and respect maximum mark boundaries. Emits `RevaluationReviewed` with `proposedHash`.
6. **ReturnedToFaculty**: Transitioned by the assigned examiner if clarification is required from faculty. Permitted at most once (`returnCount < 1`). Emits `RevaluationReturned`.
7. **Approved**: Transitioned by the assigned examiner if changes were recommended. The contract appends a new version to the result with reason `"Revaluation #<id>"`, updates `currentVersion`, and marks the request approved. Emits `RevaluationFinalized`.
8. **Upheld**: Transitioned by the assigned examiner when original marks are affirmed. The current result version remains unaltered. Emits `RevaluationFinalized`.

---

## Architectural Decisions and Security Controls

### 1. Principle of Least Privilege in Result Inspection
- **Design Choice**: Examiners and faculty do not possess blanket access to query student marks arbitrarily via `getResult`. Instead, an examiner or faculty member can view marks strictly in the context of an assigned revaluation request (via `getRevaluationMarks` or during their assigned screening/review phase). Full result versions remain tamper-evident and immutable.
- **Privacy Guarantees**: Result marks are never emitted in contract events. Events emit strictly opaque cryptographic hashes (`bytes32 resultHash` and `bytes32 proposedHash`), request IDs, and actor wallet addresses.

### 2. Dual Authorization & Governance
- Neither the system administrator nor the examiner can directly invent or supply student marks.
- Academic evaluations and revised marks can originate solely from the active faculty member assigned to the student's class.
- The examiner holds final authority to screen requests, demand reconsideration, or authorize the publication of a new version.

### 3. Off-Chain Idempotent Event Notification Pipeline
- The backend runs an event listener (`ethers.Contract.on`) coupled with a block-indexed catch-up scanner.
- Checkpoints are saved in the `event_sync_state` SQLite table, and processed transaction log hashes are tracked in `processed_events`.
- Re-scanning or server restarts never trigger duplicate notifications or repeated emails.
- Emails and in-portal notifications strictly transmit request ID, status, and portal links; they NEVER include marks, reasons, or private notes.

### 4. Pass/Fail Result Governance and Cryptographic Fingerprints
- **Mathematical Invariant**: Integer arithmetic only is utilized: a subject fails when `uint32(marks) * 100 < uint32(maxMarks) * uint32(passPercent)`. Zero marks fail unconditionally.
- **Overall Result**: An examination result is `Fail` if any subject is failed; otherwise, `Pass`.
- **Versioned Snapshots**: `passPercent` (default 40, range 1-100) is governed by the administrator (`setPassPercent`). It is snapshotted upon `publishResult`. Correction approvals and revaluation finalizations inherit the snapshot from their superseded version, guaranteeing retroactive consistency.
- **Cryptographic Fingerprint**: The result hash includes the version snapshot: `resultHash = keccak256(abi.encode(rollNo, examId, subjects, marks, maxMarks, passPercent))`.
- **Zero Public Leakage**: The public `verifyResult` endpoint returns only validity and metadata without disclosing outcome. On-chain events never emit Pass, Fail, or mark values. Outcome queries are governed by role-based access controls via `getOutcome`.

---

## Revaluation Workflow Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Student as Student (COMP2024001)
    actor Examiner as Examiner (EXM001)
    actor Faculty as Faculty (FAC001)
    participant UI as React Frontend
    participant SC as ExamResultRegistry
    participant LISTENER as Backend Event Listener
    participant DB as SQLite Notifications DB
    participant MAIL as Nodemailer SMTP

    Note over Student,SC: 1. Student Requests Revaluation
    Student->>UI: Select subjects & input reason (10-200 chars)
    UI->>SC: requestRevaluation(examId, subjectIndexes, reason)
    SC->>SC: Assert result Published & inside window
    SC->>SC: Store RevaluationRequest (status: Submitted)
    SC-->>LISTENER: Emit RevaluationRequested(id, resultKey, student, version)
    LISTENER->>DB: Record in notifications & processed_events
    LISTENER->>MAIL: Send confirmation to Student & alert to Class Examiners

    Note over Examiner,SC: 2. Examiner Screens Request
    Examiner->>UI: Review request in Examiner Queue
    Examiner->>UI: Select active class faculty & input note
    UI->>SC: screenRevaluation(id, accept=true, facultyWallet, note)
    SC->>SC: Assert examiner assigned to student class
    SC->>SC: Update status: WithFaculty
    SC-->>LISTENER: Emit RevaluationScreened(id, examiner, true, faculty)
    LISTENER->>DB: Record notifications
    LISTENER->>MAIL: Alert Faculty & update Student

    Note over Faculty,SC: 3. Faculty Academic Evaluation
    Faculty->>UI: Open assigned request in Faculty Portal
    Faculty->>UI: Inspect current marks & input revised marks (88/100)
    Faculty->>UI: Input remarks (10-200 chars)
    UI->>SC: submitFacultyReview(id, changeRecommended=true, [88], remarks)
    SC->>SC: Compute proposedHash from full result
    SC->>SC: Update status: FacultyReviewed
    SC-->>LISTENER: Emit RevaluationReviewed(id, faculty, true, proposedHash)
    LISTENER->>DB: Record notifications
    LISTENER->>MAIL: Alert Examiner review is ready

    Note over Examiner,SC: 4. Finalization & New Version Publication
    Examiner->>UI: Inspect side-by-side marks comparison & faculty remarks
    Examiner->>UI: Input finalization note & click Approve
    UI->>SC: finalizeRevaluation(id, approve=true, note)
    SC->>SC: Append Version 2 with reason "Revaluation #<id>"
    SC->>SC: Update status: Approved
    SC-->>LISTENER: Emit RevaluationFinalized(id, examiner, true, newVersion, newResultHash)
    LISTENER->>DB: Record notifications
    LISTENER->>MAIL: Notify Student of finalized outcome

    Note over Student,UI: 5. Student Inspects Updated Result
    Student->>UI: Navigate to Result History
    UI->>SC: getVersion(rollNo, examId, 2)
    SC-->>UI: Return Version 2 marks & reason "Revaluation #<id>"
```
