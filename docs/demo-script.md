# Live Demonstration Script (10-Minute Walkthrough)

This script provides an exact, structured 10-minute demonstration plan for examiners and evaluators, highlighting the core architectural principles, live multi-role blockchain execution, email-based activation with wallet challenge verification, and rigorous negative testing.

## Summary of Demonstration Timeline

- Minute 0:00 - 1:30: Problem Statement and Motivation
- Minute 1:30 - 3:00: Architecture, Separation of Duties, and Smart Contract Deployment
- Minute 3:00 - 4:30: Role 1: System Administrator Execution (On-chain Enrollment & Email Invitations)
- Minute 4:30 - 5:30: Account Activation Flow (URL Fragment Link, MetaMask Signature, Password Setup)
- Minute 5:30 - 7:00: Role 2: Faculty Execution (Draft, Publish, Correction Request)
- Minute 7:00 - 8:00: Dual Governance (Admin Side-by-Side Review & Approval)
- Minute 8:00 - 8:45: Role 3: Student Portal Execution (Result Slip, Audit Trail)
- Minute 8:45 - 9:30: Public Verification (/verify) & Cryptographic Tamper Test
- Minute 9:30 - 10:00: Advantages over Centralized Systems & Conclusion

---

### Step 1: Problem Statement and Motivation (0:00 - 1:30)

- **Context**: In traditional university examination databases, database administrators, system operators, or compromised server credentials can silently alter marks with zero cryptographic audit trail.
- **Solution**: The Tamper-Proof Online Examination Result Management System permanently anchors examination results on an immutable Ethereum smart contract. Results are versioned; modifications require dual-authorization governance; events emit privacy-preserving hashes; and any student or employer can verify authenticity independently.

---

### Step 2: Architecture and Contract Deployment (1:30 - 3:00)

1. Show the project running in the terminal:
   - Blockchain: Hardhat local node running at `http://127.0.0.1:8545` (Chain ID 31337).
   - Backend: Express server running on port 3001 with SQLite auth database.
   - Frontend: React + Vite application running on `http://localhost:5173`.
2. Point out the deployed contract address in `frontend/src/contracts/ExamResultRegistry.json`:
   - Contract Address: `0x5FbDB2315678afecb367f032d93F642f64180aa3`
   - Point out that all contract write calls require genuine gas execution and emit indexed events.

---

### Step 3: Role 1 - Administrator Portal (3:00 - 4:30)

1. **Login as Admin**:
   - Navigate to `http://localhost:5173/login`.
   - Enter Admin ID: `ADMIN001` and Password: `Admin@1234`.
   - Connect MetaMask account #0 (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`).
   - Sign the authentication nonce challenge in MetaMask.
2. **Review Overview Dashboard**:
   - Show counts of registered faculty, enrolled students, academic classes, and published results.
3. **Register Faculty & Dispatch Email Invitations**:
   - Navigate to "Register Faculty".
   - Upload sample CSV `samples/faculty.csv` or register a faculty member manually (e.g. `FAC001`, Dr. Rahul Sharma, `SE-COMP`, `sharma@example.com`).
   - Confirm transaction in MetaMask. Show the transaction confirmed panel with block number and gas used.
   - Highlight the "Invitation Delivery Status" table showing user ID, email, registered wallet, and delivery status. Point out the "Resend invitation" and "Send all pending" buttons.
4. **Register Students**:
   - Navigate to "Register Students".
   - Upload `samples/students.csv` or enroll a student manually (e.g. `COMP2024001`, Amit Patil, `SE-COMP`, `amit.patil@example.com`).
   - Confirm transaction in MetaMask. Invitations are dispatched securely with tokens in URL fragments.

---

### Step 4: Account Activation Flow (4:30 - 5:30)

1. **Simulate User Receiving Activation Link**:
   - The user receives an email containing their activation link: `http://localhost:5173/activate#token=<token>`.
   - Open the activation link in the browser.
2. **Security Features Highlighted**:
   - Point out that the token was placed after the `#` fragment symbol. Explain to the examiner that HTTP browsers never transmit URL fragments to servers, keeping the token out of reverse proxy logs and web server access logs.
   - Show that the frontend immediately sanitized the address bar using `history.replaceState` upon page load.
3. **Wallet Verification & Password Choice**:
   - Connect the registered MetaMask wallet (`0x70997970C51812dc3A010C7d01b50e0d17dc79C8` for Faculty 1).
   - If a different account is connected, the UI shows a clear error naming the expected registered wallet.
   - Click "Sign with MetaMask" to sign the single-use 5-minute cryptographic challenge.
   - Enter a secure password (e.g. `Faculty@1234`) and confirm.
   - Click "Activate Account". Account transitions to Activated. User is directed to `/login`.

---

### Step 5: Role 2 - Faculty Portal (5:30 - 7:00)

1. **Login as Activated Faculty**:
   - Connect MetaMask to Faculty account #1 (`0x70997970C51812dc3A010C7d01b50e0d17dc79C8`).
   - Login with ID: `FAC001` and password: `Faculty@1234`.
   - Sign the authentication challenge in MetaMask.
2. **Inspect Assigned Classes**:
   - Show "My Classes": `SE-COMP` and `TE-COMP` are visible with their enrolled students.
3. **Enter & Save Draft Result**:
   - Select Class: `SE-COMP`, Student: `COMP2024001` (Amit Patil), Exam: `SEM3-DEC2025`.
   - Enter subjects: DSA (82/100), OS (74/100), DBMS (88/100), DM (91/100).
   - Click "Save as Draft". Confirm transaction in MetaMask.
   - Note that draft results are NOT accessible to students.
4. **Publish Result**:
   - Click "Publish Result to Blockchain".
   - Confirm transaction in MetaMask. Result is now permanently published and immutable.
5. **Raise a Correction Request**:
   - Navigate to "Corrections".
   - Select `COMP2024001`, `SEM3-DEC2025`.
   - Modify DSA marks from 82 to 85.
   - Enter reason: "DSA marks corrected from 82 to 85 due to revaluation".
   - Click "Submit Correction to Blockchain". Confirm transaction. Status is Pending.

---

### Step 6: Dual Governance - Admin Approval (7:00 - 8:00)

1. Switch back to Admin account (`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`) and login.
2. Navigate to "Corrections".
3. Click "Review" on the pending request.
4. Highlight the side-by-side comparison:
   - Current Published Marks: DSA 82
   - Proposed Marks: DSA 85
   - Faculty Justification displayed.
5. Click "Approve Correction". Confirm transaction in MetaMask.
6. The contract automatically creates Version 2 with the updated result hash, while Version 1 remains permanently preserved.

---

### Step 7: Role 3 - Student Portal (8:00 - 8:45)

1. Switch MetaMask to Student account (`0x90F79bf6EB2c4f870365E785982E1f101E93b906`).
2. Activate and login with Roll Number: `COMP2024001` and password.
3. **View Result Slip**:
   - Student views their SEM3-DEC2025 result.
   - Point out that Version 2 is currently active (DSA: 85, Total: 338/400, Percentage: 84.50%).
   - Point out the overall "Pass" indicator in the summary hero card and the "Pass" status pill for each subject in the statement of marks table.
   - Point out student COMP2024002 who failed one subject (DM: 35/100, pass mark 40%) displaying overall "Fail" and the plain-text line "Failed in: DM".
4. **Audit Trail**:
   - Click "Audit Trail".
   - Show Version 1 (DSA 82) and Version 2 (DSA 85) with approval timestamps, transaction hashes, and on-chain overall Pass/Fail status for each version.
5. **Download Proof**:
   - Click "Download Result Slip (PDF)" and "Download JSON Proof" for offline verification.

---

### Step 7b: Role 4 - Revaluation Workflow & Examiner Portal

1. **Student Submits Revaluation Request**:
   - In Student Portal, navigate to "Revaluation".
   - Select Exam `SEM3-DEC2025`, tick subject `OS`, enter justification reason ("Discrepancy in question 4 evaluation").
   - Note the revaluation window deadline countdown (7-day window from publication).
   - Click "Submit Request" and confirm in MetaMask. Request #0 created with status `Submitted`.
2. **Examiner Screening**:
   - Login as Examiner: ID `EXM001`, Password `Examiner@1234`, MetaMask Account #6 (`0x976EA74026E726554dB657fA54763abd0C3a0aa9`).
   - Open Examiner Portal: view overview status counts and notifications inbox.
   - Navigate to Queue: open Request #0 in "Awaiting Screening".
   - Review student roll number, exam, subject, and reason.
   - Choose assigned faculty (`Dr. Rahul Sharma - FAC001`) from dropdown, enter screening note ("Forwarded for verification"), and click "Accept and Forward".
   - Transaction confirms: status transitions to `WithFaculty`.
3. **Faculty Evaluation**:
   - Switch to Faculty account (`FAC001`). Open "Revaluation Reviews".
   - View assigned request for `COMP2024001` and current OS marks (74/100).
   - Select "Recommend Mark Change", input revised marks `78`, provide remarks ("Question 4 recalculation verified"), and submit transaction.
   - Status becomes `FacultyReviewed` with cryptographic proposed hash.
4. **Examiner Finalization**:
   - Return to Examiner portal (`EXM001`). Request is now in "Awaiting Finalization".
   - Click Request: observe side-by-side comparison of current marks (74) vs faculty proposed marks (78).
   - Enter examiner justification note ("Revaluation outcome approved based on faculty recheck").
   - Click "Approve and Update Result" and confirm transaction.
   - Status transitions to `Approved`. Smart contract appends new result version with reason `Revaluation #0`.
5. **Result Verification**:
   - In Student Portal, Result History displays Version 3 with reason `Revaluation #0`.
   - Public `/verify` verifies new result hash as Valid and superseded hash as invalid.

---

### Step 8: Public Verification & Cryptographic Tamper Test (8:45 - 9:30)

1. Click "Logout". Navigate to the public `/verify` portal.
2. Note that no wallet connection or login is required for public verification.
3. Upload the downloaded JSON proof or enter the details manually:
   - Roll No: `COMP2024001`
   - Exam ID: `SEM3-DEC2025`
   - Hash: (paste the result hash)
4. Click "Verify on Blockchain":
   - Result: Valid (green verification shield).
   - Display: Matching marks, publishing faculty address, and block timestamp.
5. **Live Tamper Demonstration**:
   - Change DSA mark from 85 to 99 in the input.
   - Click "Verify on Blockchain".
   - Result: Verification Failed (red alert). Show that the recomputed keccak256 hash does not match the on-chain published hash, proving mathematical tamper-detection.

---

### Step 9: Advantages over Centralized Systems & Conclusion (9:30 - 10:00)

- Summarize the 5 key advantages:
  1. Permanent immutability: Database admins cannot silently edit marks.
  2. Dual governance: Mark corrections require 2 independent roles.
  3. Privacy: Grades are not leaked in public contract events; emails are strictly off-chain.
  4. Public verifiability: Eliminates third-party paper verification delays.
  5. Security: Single-use fragment activation tokens, wallet ECDSA signatures, and immediate session invalidation upon password reset.
