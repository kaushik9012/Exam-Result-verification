# Process Flowcharts

This document illustrates the operational logic and control flow for each subsystem of the Tamper-Proof Online Examination Result Management System.

## 1. Authentication and Authorization Flow

```mermaid
flowchart TD
    Start([User Initiates Login]) --> EnterCreds[Enter ID / Roll No and Password]
    EnterCreds --> PostLogin[POST /api/auth/login]
    PostLogin --> CheckLock{Is Account Locked?}
    CheckLock -- Yes --> ErrLock[Return 'Invalid credentials' / Account Locked]
    CheckLock -- No --> BcryptCheck{Verify bcrypt hash}
    BcryptCheck -- Fail --> IncFail[Increment Failed Attempts]
    IncFail --> CheckAttempts{Attempts >= 5?}
    CheckAttempts -- Yes --> SetLock[Lock Account for 15 Minutes]
    CheckAttempts -- No --> ErrCreds[Return 'Invalid credentials']
    
    BcryptCheck -- Success --> GenNonce[Generate 32-byte Cryptographic Nonce]
    GenNonce --> StoreNonce[Store nonce with 5-minute expiry in SQLite]
    StoreNonce --> SendNonce[Return Challenge Message to Frontend]
    
    SendNonce --> PromptSign[MetaMask Prompts personal_sign]
    PromptSign --> CheckUserReject{User Signed in Wallet?}
    CheckUserReject -- No --> SignAbort[Authentication Aborted by User]
    CheckUserReject -- Yes --> PostVerify[POST /api/auth/verify]
    
    PostVerify --> CheckExpiry{Nonce Expired?}
    CheckExpiry -- Yes --> ClearN1[Clear Nonce & Return Challenge Expired]
    CheckExpiry -- No --> Recover[Recover Signer Address from Signature]
    Recover --> QueryChain[Call Smart Contract getWalletById]
    QueryChain --> CheckMatch{Recovered Wallet == Registered Wallet?}
    CheckMatch -- No --> ClearN2[Clear Nonce & Return Wallet Mismatch Error]
    CheckMatch -- Yes --> CheckActive{Contract getUser active == true?}
    CheckActive -- No --> ClearN3[Clear Nonce & Return Inactive Account Error]
    CheckActive -- Yes --> InvalidateNonce[Invalidate Nonce]
    InvalidateNonce --> IssueJWT[Issue 1-Hour JWT containing id, role, wallet]
    IssueJWT --> RedirectRole[Redirect to Role Dashboard]
```

## 2. Result Entry and Publishing Flow

```mermaid
flowchart TD
    StartFaculty([Faculty Logs In]) --> SelectClass[Select Assigned Class]
    SelectClass --> SelectStudent[Select Enrolled Student]
    SelectStudent --> EnterMarks[Input Subject Codes, Marks, Maximum Marks]
    EnterMarks --> ChooseAction{Select Save Draft or Publish}
    
    ChooseAction -- Save Draft --> CallUpload[Call contract uploadResult]
    CallUpload --> ValArray{Validate Arrays: Lengths Match, Subjects <= 12, Marks <= Max}
    ValArray -- Fail --> RevUpload[Transaction Reverts with Custom Error]
    ValArray -- Pass --> CheckClass{Is Student in Faculty Assigned Class?}
    CheckClass -- No --> RevClass[Revert ClassNotAssigned]
    CheckClass -- Yes --> CheckPub{Is Result Already Published?}
    CheckPub -- Yes --> RevPub[Revert ResultAlreadyPublished]
    CheckPub -- No --> StoreDraft[Store/Overwrite Draft at Version 1]
    StoreDraft --> EmitDraft[Emit ResultDrafted Event]
    
    ChooseAction -- Publish --> CallPublish[Call contract publishResult]
    CallPublish --> CheckExists{Draft Result Exists?}
    CheckExists -- No --> RevNotFound[Revert ResultNotFound]
    CheckExists -- Yes --> SetPub[Set Status to Published]
    SetPub --> EmitPub[Emit ResultPublished Event with Result Hash]
    EmitPub --> Immutable[Result Becomes Permanently Immutable]
```

## 3. Result Correction and Governance Flow

```mermaid
flowchart TD
    StartCorrection([Faculty Detects Discrepancy]) --> CheckStatus{Is Result Published?}
    CheckStatus -- No --> RejectCorrection[Revert ResultNotPublished: Must Edit Draft]
    CheckStatus -- Yes --> InputNewMarks[Input Proposed Marks & Justification Reason]
    InputNewMarks --> CallReq[Call contract requestCorrection]
    CallReq --> StoreReq[Store CorrectionRequest with Status Pending]
    StoreReq --> EmitReq[Emit CorrectionRequested Event]
    
    EmitReq --> AdminReview([Administrator Reviews Request])
    AdminReview --> Compare[Side-by-Side Comparison of Current vs Proposed Marks]
    Compare --> AdminDecision{Admin Decision}
    
    AdminDecision -- Reject --> EnterNote[Admin Inputs Rejection Note]
    EnterNote --> CallReject[Call contract rejectCorrection]
    CallReject --> SetRej[Set Status to Rejected]
    SetRej --> EmitRej[Emit CorrectionRejected Event]
    SetRej --> CurrentIntact[Current Version Remains Unchanged]
    
    AdminDecision -- Approve --> CallApprove[Call contract approveCorrection]
    CallApprove --> IncVer[Increment currentVersion to newVersion]
    CallApprove --> ComputeHash[Compute New Result Hash]
    ComputeHash --> StoreVer[Store New Version Struct in Versions Mapping]
    StoreVer --> SetAppr[Set Request Status to Approved]
    SetAppr --> EmitAppr[Emit CorrectionApproved Event]
    EmitAppr --> UpdateCurrent[New Version Becomes Active; Historical Versions Preserved]
```
