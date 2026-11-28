# Examledger - Tamper-Proof Online Examination Result Management System

A decentralized, institutional-grade examination result management platform utilizing Ethereum smart contracts, dual-authorization governance, and cryptographic audit trails to permanently eliminate unauthorized mark alterations in academic institutions.

---

## 1. Problem Statement

In conventional academic result management systems, examination data is stored in centralized relational databases (such as MySQL or PostgreSQL). This architecture introduces significant vulnerabilities:
1. **Silent Mark Alteration**: Anyone with database access (system administrators, database operators, or compromised server accounts) can silently alter student marks directly with standard SQL `UPDATE` queries.
2. **Absence of Proof**: Traditional application logs can be cleared, truncated, or forged by privileged actors, leaving no mathematical proof of tampering.
3. **Delayed Detection**: Discrepancies between printed result slips and centralized database records often go unnoticed for semesters or years.
4. **Third-Party Verification Bottleneck**: Employers, verification agencies, and higher-education institutions must rely on slow, manual, paid paper verification from registrar offices.

This project solves these vulnerabilities by storing examination results, version histories, and role authorizations directly on an immutable Ethereum smart contract.

---

## 2. System Architecture and Component Interaction

The platform employs a three-tier hybrid architecture balancing institutional privacy, strict authentication, and on-chain immutability:

1. **Smart Contract Tier (`ExamResultRegistry.sol`)**:
   - Deployed on Ethereum (Hardhat local node for development; Sepolia testnet for public staging).
   - Serves as the single source of truth for user roles, class assignments, draft results, published marks, and versioned corrections.
   - Enforces business rules and role separation at the EVM opcode level using custom Solidity errors.

2. **Authentication Backend (Node 20, Express, SQLite, Nodemailer)**:
   - Responsible strictly for credential management, email invitation dispatch, and two-phase challenge-response authentication.
   - Stores salted bcrypt password hashes (cost 12) and off-chain contact emails in SQLite (`auth.db`).
   - Emails are NEVER written to the smart contract, events, or any on-chain data.
   - Issues short-lived (1-hour) JSON Web Tokens (JWT) containing `tokenVersion` for instantaneous session revocation upon password reset or change.

3. **Frontend Application (React 18, Vite, ethers v6)**:
   - Connects to the user's browser wallet via `window.ethereum` (MetaMask BrowserProvider).
   - Direct on-chain interaction: All transaction submissions (faculty publishing, admin approvals, user registrations) are broadcast directly from MetaMask to the blockchain node.
   - Account Activation (`/activate#token=...`): Reads the token from the URL fragment (so the token is never sent in HTTP headers or logged in server access logs), immediately clears the fragment from the browser bar with `history.replaceState`, verifies the connected MetaMask wallet matches the on-chain registered wallet, signs a nonce challenge, and sets the user's chosen password.
   - Public Verifier (`/verify`): Allows anyone to verify any student result slip directly against the smart contract without logging in.

### Cryptographic Result Hash Formula

To ensure deterministic verification between the Solidity smart contract and the JavaScript frontend, both layers use an identical ABI encoding and hash formula:

```solidity
resultHash = keccak256(abi.encode(rollNo, examId, subjects, marks, maxMarks, passPercent));
```

In the frontend, this computation is performed using ethers v6 `AbiCoder`:
```javascript
import { ethers } from 'ethers';

export function computeResultHash(rollNo, examId, subjects, marks, maxMarks, passPercent = 40) {
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = abiCoder.encode(
    ['string', 'string', 'string[]', 'uint16[]', 'uint16[]', 'uint8'],
    [rollNo, examId, subjects, marks, maxMarks, Number(passPercent)]
  );
  return ethers.keccak256(encoded);
}
```

### Pass/Fail Result Rule
- **Subject-Level Rule**: A subject is failed when `uint32(marks) * 100 < uint32(maxMarks) * uint32(passPercent)` (integer arithmetic only, no division). Otherwise, it is passed. Marks of 0 are always failed.
- **Overall Result Rule**: The overall result is `Fail` if at least one subject is failed. Otherwise, it is `Pass`.
- **Version Snapshot**: `passPercent` defaults to 40% and is configurable by the admin (range 1-100) via `setPassPercent(uint8)`. Results snap snapshot `passPercent` upon `publishResult`. Versions created through corrections (`approveCorrection`) and revaluations (`finalizeRevaluation`) inherit the `passPercent` of the superseded version.
- **Outcome Querying**: Pure/view helpers `isSubjectPassed` and `getOutcome(rollNo, examId, version)` evaluate outcomes on-chain under least-privilege role restrictions. Neither events nor `verifyResult` reveal student marks or Pass/Fail outcomes.

---

## 3. Data Flow

### A. User Registration and Email-Based Activation Flow
1. Administrator registers faculty or students on-chain via `registerFaculty` or `registerStudent` (or their batch equivalents).
2. Once the blockchain transaction confirms, frontend calls `POST /api/admin/invitations` with user IDs and contact emails.
3. Backend validates on-chain that each ID is registered, active, and unactivated. It stores the email, creates a 32-byte cryptographic token, stores only its SHA-256 hash (48-hour expiry), and sends an activation email via Nodemailer.
4. The activation link format is `{APP_URL}/activate#token={token}`. Placing the token in the URL fragment prevents it from ever being logged in reverse proxy or web server access logs.
5. The user clicks the activation link, connects MetaMask, and signs a single-use 5-minute nonce challenge.
6. Backend recovers the signer address, asserts it matches the registered on-chain wallet for that ID, validates password complexity (min 8 characters, at least one letter and digit), stores the bcrypt hash (cost 12), and marks the account activated.

### B. Authentication Data Flow
1. User enters ID/roll number and password on the login screen.
2. Backend validates password against off-chain bcrypt hash and generates a single-use 32-byte cryptographic nonce with a 5-minute expiry.
3. Frontend prompts MetaMask to sign the nonce challenge via `personal_sign`.
4. Backend recovers the signer address, calls `contract.getWalletById(id)` to ensure the recovered address matches the on-chain registered wallet, verifies `user.active == true`, and issues a 1-hour JWT.
5. If the user switches accounts or networks in MetaMask during an active session, the frontend terminates the session immediately.

### C. Result Publication Data Flow
1. Active faculty member selects their assigned class, student, and enters subject marks (up to 12 subjects).
2. Faculty signs transaction calling `uploadResult(...)`. The contract validates that the student belongs to the faculty's assigned class and records a `Draft` version.
3. Once satisfied, faculty calls `publishResult(...)`. The status transitions irreversibly to `Published`, emitting a `ResultPublished` event containing the cryptographic result hash.

### D. Correction and Governance Data Flow
1. Once published, marks cannot be directly updated by any faculty or administrator.
2. If a revaluation or correction is needed, the faculty calls `requestCorrection(...)` with revised marks and a mandatory justification reason.
3. The administrator inspects the original and proposed marks side-by-side in the admin portal.
4. If approved via `approveCorrection(...)`, the contract appends Version 2 to the mapping and updates `currentVersion`. Version 1 remains permanently preserved in the on-chain audit history.
5. If rejected via `rejectCorrection(requestId, note)`, Version 1 remains active and the rejection note is logged.

### E. Student Revaluation and Examiner Governance Data Flow
1. **Revaluation Window**: Students can request revaluation within `revaluationWindowDays` (default 7 days, configurable 1-30 days by admin) from publication.
2. **Student Submission**: The student selects subjects and submits `requestRevaluation(...)` with a justification reason (10 to 200 characters). The request status becomes `Submitted`.
3. **Withdrawal**: While status is `Submitted`, the student can withdraw the request via `withdrawRevaluation(...)`.
4. **Examiner Screening**: An assigned examiner evaluates the request via `screenRevaluation(...)`:
   - If rejected, a mandatory note (10-200 chars) is recorded, and status transitions to `Rejected`.
   - If accepted, the examiner assigns an active faculty member teaching that class, and status transitions to `WithFaculty`.
5. **Faculty Review**: The assigned faculty evaluates the student paper and calls `submitFacultyReview(...)`:
   - If recommending no change, status becomes `FacultyReviewed` with empty proposed marks.
   - If recommending mark change, revised marks are submitted for requested subjects (at least one mark must differ and none may exceed maximum marks). Status transitions to `FacultyReviewed` and a proposed result hash is computed.
6. **Examiner Evaluation & Action**:
   - **Return to Faculty**: If clarification is required, examiner calls `returnToFaculty(...)` with a note. Allowed at most once (`returnCount <= 1`), status becomes `ReturnedToFaculty`.
   - **Finalize - Uphold**: Examiner calls `finalizeRevaluation(id, false, note)`. Status becomes `Upheld`, original marks remain unchanged.
   - **Finalize - Approve**: If changes were recommended, examiner calls `finalizeRevaluation(id, true, note)`. The smart contract appends a NEW result version with reason `Revaluation #id`, sets it as `currentVersion`, and status becomes `Approved`. Old versions are never overwritten.

### F. Off-Chain Idempotent Event Notifications Data Flow
1. The backend operates an event listener utilizing `ethers` contract listeners combined with a persistent catch-up scanner tracking `last_block` in SQLite.
2. Blockchain revaluation events (`RevaluationRequested`, `RevaluationScreened`, `RevaluationReviewed`, `RevaluationReturned`, `RevaluationFinalized`) are deduplicated through an idempotent `processed_events` log.
3. Plain-text privacy-preserving notification emails are dispatched via Nodemailer. Emails strictly contain the request ID, status, and portal link - NEVER raw marks, reasons, or notes.
4. An in-portal notifications table in SQLite feeds real-time notification popovers and unread counts across Admin, Faculty, Student, and Examiner portals.

---

## 4. Security Measures and Vulnerabilities Addressed

| Vulnerability | Mitigation in this System |
|---|---|
| Unauthorized Mark Alteration | Marks are committed to smart contract state; only authorized faculty can upload, and changes require dual approval. |
| Privilege Escalation by Admin | Separation of duties: The administrator has no contract function to create or edit student marks. |
| Score Leakage on Public Log | Privacy-preserving events: `ResultDrafted`, `ResultPublished`, and `CorrectionApproved` emit only cryptographic hashes, not raw scores. |
| Identity & Email Privacy | Emails are strictly stored off-chain in SQLite and NEVER written to the blockchain or contract events. |
| Token Logging in Server Access Logs | Activation tokens are delivered via URL fragments (`#token=...`), ensuring browsers never transmit them to servers in HTTP request paths. |
| Sybil and Identity Spoofing | Two-way bijection: One ID maps to exactly one wallet address, and one wallet maps to exactly one ID on-chain. |
| Account Takeover / Brute Force | Generic auth errors, 5-minute single-use nonce challenge, 15-minute account lock after 5 failed password attempts. |
| Session Invalidation on Password Reset | Backend embeds `tokenVersion` in JWTs and checks it on every authenticated call. Admin password resets immediately increment `tokenVersion`, invalidating all active sessions. |
| Batch Injection Attacks | Maximum batch registration limit of 25 records per transaction with intra-batch duplicate detection. |
| Re-entrancy & Native Value Drain | Contract rejects any native ETH transfers via reverting `receive()` and `fallback()` functions. No payable functions. |
| Replay Attacks | Nonces are stored with strict timestamps and deleted immediately upon first verification. |

---

## 5. Design Decisions

1. **Email-Based Activation and Off-Chain Privacy**:
   - Temporary passwords have been completely eliminated. Users set their own password during activation, verified by a cryptographic signature from their on-chain wallet.
   - Emails are considered sensitive personal identifiable information (PII) and are stored exclusively in the local backend SQLite database, never on-chain.
2. **Why Passwords are Stored Off-Chain**:
   - Blockchains are public ledgers. Storing passwords, even hashed, on-chain would expose them to dictionary attacks and permanent public archival. Passwords and session nonces are kept in a local SQLite database secured with bcrypt (cost 12).
3. **Public Data and Privacy Considerations**:
   - Examination events broadcast on the blockchain do NOT include raw subject marks. Events emit `resultHash`, `rollNo`, `examId`, and version numbers. This ensures that arbitrary blockchain explorers cannot harvest student grades, while still maintaining full transparency of grade updates.
4. **Deactivation over Deletion**:
   - When a faculty member or student leaves the institution, `setUserActive(address, false)` is invoked. Users are never deleted from contract storage, preserving the historical provenance of every result entered by past faculty.
5. **Draft vs Published Results**:
   - Drafts allow faculty to enter marks incrementally or collaborate before final sign-off. Students are barred by access control from viewing unpublished draft marks.

---

## 6. Prerequisites

- **Node.js**: Version 20.x or later.
- **npm**: Version 10.x or later.
- **MetaMask**: Browser extension installed in Chrome, Brave, or Firefox.
- **Git**: Installed for version control.

---

## 7. Setup and Run Commands

### 1. Install Dependencies
Install dependencies for root, backend, and frontend:
```bash
# Root dependencies (Hardhat, Toolbox)
npm install

# Backend dependencies (Express, Nodemailer, SQLite)
cd backend && npm install && cd ..

# Frontend dependencies (React, Vite, ethers)
cd frontend && npm install && cd ..
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env`:
```bash
copy .env.example .env
```
Key configuration values in `.env`:
- `DEPLOYER_PRIVATE_KEY`: `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` (Hardhat Account #0)
- `ADMIN_ID`: `ADMIN001`
- `ADMIN_PASSWORD`: `Admin@1234`
- `PORT`: `3001`
- `JWT_SECRET`: `tamper-proof-exam-secret-key-production`
- `APP_URL`: `http://localhost:5173`

#### SMTP Setup (for Email Invitations)
To dispatch real activation emails via Gmail:
1. Enable 2-Step Verification in your Google Account.
2. Generate an App Password (select "Mail" and "Windows Computer").
3. Update `.env`:
```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-institutional-email@gmail.com
SMTP_PASS=your-16-char-app-password
MAIL_FROM=no-reply@institution.edu
APP_URL=http://localhost:5173
```
*Note: If SMTP credentials are left blank, the backend gracefully flags invitation delivery as failed with a clear error prompt in the admin portal, allowing testing without live mail delivery.*

### 3. Compile Smart Contract
```bash
npm run compile
```

### 4. Run Automated Test Suites
Run the entire automated test suite (147 tests covering smart contracts, revaluation lifecycle, activation, and notifications):
```bash
# Run core smart contract registry tests (83 tests)
npm run test

# Run revaluation state machine tests (53 tests)
npx hardhat test test/Revaluation.test.js

# Run backend revaluation event listener & notifications tests (3 tests)
npx hardhat test test/backend-revaluation.test.js

# Run backend activation, invitation, and security test suite (8 tests)
npx hardhat test test/backend-activation.test.js

# Or run all 147 tests in a single command
npx hardhat test
```

### 5. Start Local Blockchain Node
In a separate terminal window:
```bash
npm run chain
```
This launches the Hardhat local node at `http://127.0.0.1:8545` (Chain ID: 31337) with 20 pre-funded test accounts.

### 6. Deploy Contract
In the main terminal:
```bash
npm run deploy
```
This compiles the contract, deploys `ExamResultRegistry`, and writes the address, ABI, and chain configuration directly to:
- `frontend/src/contracts/ExamResultRegistry.json`
- `backend/src/contracts/ExamResultRegistry.json`

### 7. Seed Demo Data (Optional)
To register sample faculty and students and publish a demo result:
```bash
npm run seed
```

### 8. Start Backend & Frontend
You can launch both concurrently:
```bash
npm run dev
```
Or start them individually:
- Backend: `npm run backend` (runs on `http://localhost:3001`)
- Frontend: `npm run frontend` (runs on `http://localhost:5173`)

---

## 8. MetaMask Configuration

1. Open MetaMask and click the Network selector.
2. Add a new manual network:
   - **Network Name**: Hardhat Local
   - **RPC URL**: `http://127.0.0.1:8545`
   - **Chain ID**: `31337`
   - **Currency Symbol**: `ETH`
3. Import the default accounts using their private keys:
   - **Admin (Account #0)**: `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80`
   - **Faculty 1 (Account #1)**: `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d`
   - **Faculty 2 (Account #2)**: `0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a`
   - **Student 1 (Account #3)**: `0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6`
   - **Student 2 (Account #4)**: `0x47e179ec3427449b3b9c1b4ee3c3149ce500e45b3f75a2f314f26c17028d10ee`
   - **Examiner 1 (Account #6)**: `0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e`

### Seeded Demo Accounts (Ready to Test)

| Role | User ID / Roll No | Password | MetaMask Account | Address |
|---|---|---|---|---|
| Admin | ADMIN001 | Admin@1234 | Account #0 | 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 |
| Faculty | FAC001 | Faculty@1234 | Account #1 | 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 |
| Faculty | FAC002 | Faculty@1234 | Account #2 | 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC |
| Student | COMP2024001 | Student@1234 | Account #3 | 0x90F79bf6EB2c4f870365E785982E1f101E93b906 |
| Student | COMP2024002 | Student@1234 | Account #4 | 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65 |
| Examiner | EXM001 | Examiner@1234 | Account #6 | 0x976EA74026E726554dB657fA54763abd0C3a0aa9 |

### Troubleshooting Local Blockchain Nonce Sync
If MetaMask reports `Nonce too high` or `Nonce too low` when submitting a transaction after node restart:
1. In MetaMask, open Settings > Advanced.
2. Click **Clear activity tab data** (in older versions: **Reset account**).
3. This resets MetaMask's local nonce cache to match the fresh local blockchain without affecting your balance or private keys.

---

## 9. Sample CSV File Formats

### Examiner Import (`samples/examiners.csv`)
Columns: `publicKey`, `id`, `name`, `role`, `class`, `email`
```csv
publicKey,id,name,role,class,email
0x976EA74026E726554dB657fA54763abd0C3a0aa9,EXM001,Prof. Charles Babbage,EXAMINER,SE-COMP;TE-COMP,charles.babbage@example.com
0x14dC79964da2C08b23698B3D3cc7Ca32193d9955,EXM002,Dr. Ada Lovelace,EXAMINER,FE-COMP;SE-IT,ada.lovelace@example.com
```

### Faculty Import (`samples/faculty.csv`)
Columns: `publicKey`, `id`, `name`, `role`, `class`, `email`
```csv
publicKey,id,name,role,class,email
0x70997970C51812dc3A010C7d01b50e0d17dc79C8,FAC001,Dr. Rahul Sharma,FACULTY,SE-COMP;TE-COMP,sharma@example.com
0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC,FAC002,Prof. Anjali Desai,FACULTY,FE-COMP;SE-IT,desai@example.com
```

### Student Import (`samples/students.csv`)
Columns: `publicKey`, `rollNo`, `name`, `class`, `email`
```csv
publicKey,rollNo,name,class,email
0x90F79bf6EB2c4f870365E785982E1f101E93b906,COMP2024001,Amit Patil,SE-COMP,amit.patil@example.com
0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65,COMP2024002,Sneha Kulkarni,SE-COMP,sneha.k@example.com
0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc,IT2024001,Rohan Joshi,SE-IT,rohan.j@example.com
```

### Results Import (`samples/results.csv`)
Columns: `rollNo`, `examId`, `subjectCode`, `marks`, `maxMarks`
```csv
rollNo,examId,subjectCode,marks,maxMarks
COMP2024001,SEM3-DEC2025,DSA,82,100
COMP2024001,SEM3-DEC2025,OS,74,100
COMP2024001,SEM3-DEC2025,DBMS,88,100
COMP2024001,SEM3-DEC2025,DM,91,100
```

---

## 10. Advantages Over Centralized Systems

1. **Guaranteed Immutability**: No individual, including server root administrators or database owners, can alter an existing published result without triggering a public on-chain event.
2. **Dual-Governance Accountability**: Grade updates require faculty initiation followed by administrative approval. Every approval creates a new version while locking past versions.
3. **Public Mathematical Verification**: Anyone can independently verify a result slip by calculating `keccak256(abi.encode(...))` and calling `verifyResult(...)`. No registration or payment is required.
4. **Permanent Audit Trail**: Every status change, class assignment, publication, and correction is permanently timestamped on the blockchain ledger.
5. **No Single Point of Failure**: Examination records remain accessible even if the institutional web portal goes offline, as data resides across the distributed Ethereum network.
