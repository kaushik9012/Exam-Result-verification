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

## 4. Examiner Registration and Invitation Flow

```mermaid
flowchart TD
    AdminStart([Admin Logs In]) --> OpenReg[Navigate to Register Examiners]
    OpenReg --> ChooseMethod{Input Method}
    ChooseMethod -- Manual Form --> FormInput[Enter Wallet, ID, Name, Classes, Email]
    ChooseMethod -- Bulk CSV --> CSVUpload[Upload CSV: publicKey,id,name,role,class,email]
    
    FormInput --> SubmitTx[Submit registerExaminer on Blockchain]
    CSVUpload --> BatchTx[Submit registerExaminerBatch on Blockchain, Max 25]
    
    SubmitTx --> ValEx{Validate Wallet, ID Uniqueness, and Classes}
    BatchTx --> ValEx
    
    ValEx -- Fail --> RevEx[Transaction Reverted with Custom Error]
    ValEx -- Pass --> StoreEx[Store User with Role.Examiner & Map Classes]
    StoreEx --> EmitRegEx[Emit UserRegistered and ClassAssigned Events]
    EmitRegEx --> PostBackend[POST /api/admin/invite with email, id, role=examiner]
    PostBackend --> DBInsert[Store User in SQLite with Status Sent & Invitation Token]
    DBInsert --> MailDispatch[Send Plain-Text Activation Link via Nodemailer]
    MailDispatch --> ExDone([Examiner Receives Email to Activate Account])
```

## 5. Revaluation State Machine Workflow

```mermaid
flowchart TD
    StuStart([Student Requests Revaluation]) --> ValWindow{Published Result within Window Days?}
    ValWindow -- Expired --> RevWindow[Revert RevaluationWindowClosed]
    ValWindow -- Valid --> ValSubs{Validate Subjects, Reason 10-200 chars}
    ValSubs -- Fail --> RevSub[Revert InvalidSubjectIndex or InvalidReasonLength]
    ValSubs -- Pass --> CreateReq[Store RevaluationRequest with Status Submitted]
    CreateReq --> EmitReq[Emit RevaluationRequested Event]
    
    CreateReq --> BranchScreen{Action while Submitted}
    BranchScreen -- Student Withdraws --> WithReq[withdrawRevaluation: Status Withdrawn]
    BranchScreen -- Examiner Screens --> ScreenAction{Screening Decision}
    
    ScreenAction -- Reject --> RejReq[screenRevaluation accept=false, Mandatory Note]
    RejReq --> SetRej[Status Rejected: RevaluationScreened emitted]
    
    ScreenAction -- Accept --> FwdReq[screenRevaluation accept=true, Select Assigned Faculty]
    FwdReq --> SetWF[Status WithFaculty: RevaluationScreened emitted]
    
    SetWF --> FacReview([Assigned Faculty Reviews Examination Paper])
    FacReview --> FacChoice{Faculty Recommendation}
    
    FacChoice -- No Change --> SubNoChange[submitFacultyReview changeRecommended=false]
    FacChoice -- Change Recommended --> SubChange[submitFacultyReview changeRecommended=true, Input Revised Marks]
    
    SubNoChange --> SetFR[Status FacultyReviewed, proposedHash Computed]
    SubChange --> SetFR
    
    SetFR --> ExReview([Assigned Examiner Evaluates Review])
    ExReview --> ExDecision{Examiner Decision}
    
    ExDecision -- Return to Faculty --> RetFac{Has Return Limit Been Reached?}
    RetFac -- Yes --> RevLimit[Revert ReturnLimitReached: Max 1 Return]
    RetFac -- No --> ExecReturn[returnToFaculty with Note: Status ReturnedToFaculty]
    ExecReturn --> SetWF
    
    ExDecision -- Uphold Marks --> FinalUphold[finalizeRevaluation approve=false with Note]
    FinalUphold --> SetUpheld[Status Upheld: Current Version Marks Unaltered]
    
    ExDecision -- Approve Correction --> CheckRec{Was Change Recommended?}
    CheckRec -- No --> RevNoRec[Revert ChangeNotRecommended]
    CheckRec -- Yes --> FinalApprove[finalizeRevaluation approve=true with Note]
    FinalApprove --> AppendVer[Append New Result Version, reason 'Revaluation #id']
    AppendVer --> SetApproved[Status Approved: New Version Set to Current]
    AppendVer --> EmitFinal[Emit RevaluationFinalized Event with New Hash]
```

## 6. Backend Off-Chain Idempotent Notifications Pipeline

```mermaid
flowchart TD
    ChainEvent([Smart Contract Emits Revaluation Event]) --> Listener[ethers Contract Event Listener & Catch-Up Scan]
    Listener --> ReadSync[Query event_sync_state for Last Processed Block]
    ReadSync --> EvLoop[Iterate Confirmed Blockchain Events]
    EvLoop --> CheckIdemp{Event in processed_events SQLite Table?}
    CheckIdemp -- Yes --> SkipEv[Skip Duplicate Event: Guarantee Idempotency]
    CheckIdemp -- No --> RecordEv[Record Event in processed_events Table]
    
    RecordEv --> RouteEv{Event Type}
    RouteEv -- RevaluationRequested --> NotifyExStu[Notify Class Examiners and Student]
    RouteEv -- RevaluationScreened --> NotifyFacStu[Notify Assigned Faculty and Student]
    RouteEv -- RevaluationReviewed --> NotifyEx[Notify Assigned Examiner]
    RouteEv -- RevaluationReturned --> NotifyFac[Notify Assigned Faculty]
    RouteEv -- RevaluationFinalized --> NotifyStuFin[Notify Student with Outcome]
    
    NotifyExStu --> InsertNotif[Insert In-Portal Notification Record in SQLite]
    NotifyFacStu --> InsertNotif
    NotifyEx --> InsertNotif
    NotifyFac --> InsertNotif
    NotifyStuFin --> InsertNotif
    
    InsertNotif --> SendMail[Send Plain-Text Email via Nodemailer: Request ID + Status Only]
    SendMail --> PortalSync[User Receives Email and Sees Badge in In-Portal Inbox]
```

## 7. Pass/Fail Decision Logic Flow

```mermaid
flowchart TD
    StartCheck([Evaluate Result Version]) --> Init[Read Version Subjects, Marks, MaxMarks, PassPercent]
    Init --> SetCounts[Initialize failedCount = 0, failedIndexes = empty]
    SetCounts --> LoopSubs{For Each Subject i in 0..N-1}
    
    LoopSubs --> CheckZero{Is marks[i] == 0?}
    CheckZero -- Yes --> MarkFail[Mark Subject as Failed]
    CheckZero -- No --> CheckMath{marks[i] * 100 < maxMarks[i] * passPercent?}
    CheckMath -- Yes --> MarkFail
    CheckMath -- No --> MarkPass[Mark Subject as Passed]
    
    MarkFail --> IncFail[Increment failedCount & Record Index i]
    IncFail --> CheckNext{More Subjects?}
    MarkPass --> CheckNext
    
    CheckNext -- Yes --> LoopSubs
    CheckNext -- No --> EvalOverall{Is failedCount == 0?}
    
    EvalOverall -- Yes --> ResPass[Overall Result: Pass]
    EvalOverall -- No --> ResFail[Overall Result: Fail with failedSubjectIndexes]
```
