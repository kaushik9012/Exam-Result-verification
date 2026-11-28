const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("ExamResultRegistry - Examiner & Revaluation", function () {
  let registry;
  let admin, faculty, examiner, student, otherFaculty, otherExaminer, outsider;

  const CLASS_CS101 = "CS-101";
  const CLASS_EE201 = "EE-201";
  const EXAM_ID = "MID-2025";
  const ROLL_NO = "STU-001";
  const SUBJECTS = ["Math", "Data Structures", "Physics"];
  const MARKS = [80, 85, 90];
  const MAX_MARKS = [100, 100, 100];

  function computeResultHash(rollNo, examId, subjects, marks, maxMarks, passPercent = 40) {
    const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
      ["string", "string", "string[]", "uint16[]", "uint16[]", "uint8"],
      [rollNo, examId, subjects, marks, maxMarks, passPercent]
    );
    return ethers.keccak256(encoded);
  }

  beforeEach(async function () {
    [admin, faculty, examiner, student, otherFaculty, otherExaminer, outsider] = await ethers.getSigners();

    const Factory = await ethers.getContractFactory("ExamResultRegistry");
    registry = await Factory.deploy();
    await registry.waitForDeployment();

    // Register active faculty with CS-101
    await registry.registerFaculty(faculty.address, "FAC-001", "Dr. Alan Turing", [CLASS_CS101]);

    // Register other faculty with EE-201
    await registry.registerFaculty(otherFaculty.address, "FAC-002", "Dr. Ada Lovelace", [CLASS_EE201]);

    // Register active examiner with CS-101
    await registry.registerExaminer(examiner.address, "EXM-001", "Prof. Charles Babbage", [CLASS_CS101]);

    // Register other examiner with EE-201
    await registry.registerExaminer(otherExaminer.address, "EXM-002", "Prof. Grace Hopper", [CLASS_EE201]);

    // Register student in CS-101
    await registry.registerStudent(student.address, ROLL_NO, "John Doe", CLASS_CS101);

    // Upload & publish a result
    await registry.connect(faculty).uploadResult(ROLL_NO, EXAM_ID, SUBJECTS, MARKS, MAX_MARKS);
    await registry.connect(faculty).publishResult(ROLL_NO, EXAM_ID);
  });

  describe("1. Examiner Registration and Management", function () {
    it("should allow admin to register an examiner with classes", async function () {
      const u = await registry.getUser(examiner.address);
      expect(u.id).to.equal("EXM-001");
      expect(u.name).to.equal("Prof. Charles Babbage");
      expect(u.role).to.equal(4n); // Role.Examiner
      expect(u.active).to.be.true;

      const [hashes, labels] = await registry.getExaminerClasses(examiner.address);
      expect(labels.length).to.equal(1);
      expect(labels[0]).to.equal(CLASS_CS101);
    });

    it("should allow admin to register examiners in batch", async function () {
      const [, , , , , , , ex3, ex4] = await ethers.getSigners();
      await registry.registerExaminerBatch(
        [ex3.address, ex4.address],
        ["EXM-003", "EXM-004"],
        ["Examiner Three", "Examiner Four"],
        [[CLASS_CS101], [CLASS_EE201]]
      );
      const u3 = await registry.getUser(ex3.address);
      expect(u3.id).to.equal("EXM-003");
      const u4 = await registry.getUser(ex4.address);
      expect(u4.id).to.equal("EXM-004");
    });

    it("should revert if non-admin tries to register examiner", async function () {
      await expect(
        registry.connect(examiner).registerExaminer(outsider.address, "EXM-999", "Fake Examiner", [CLASS_CS101])
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("should revert on duplicate examiner wallet", async function () {
      await expect(
        registry.registerExaminer(examiner.address, "EXM-DIFF", "Another Name", [CLASS_CS101])
      ).to.be.revertedWithCustomError(registry, "DuplicateWallet");
    });

    it("should revert on duplicate examiner ID", async function () {
      await expect(
        registry.registerExaminer(outsider.address, "EXM-001", "Another Name", [CLASS_CS101])
      ).to.be.revertedWithCustomError(registry, "DuplicateId");
    });

    it("should revert if admin wallet is registered as examiner", async function () {
      await expect(
        registry.registerExaminer(admin.address, "EXM-ADMIN", "Admin Examiner", [CLASS_CS101])
      ).to.be.revertedWithCustomError(registry, "AdminCannotBeRegistered");
    });

    it("should allow admin to assign and remove classes for examiner", async function () {
      await registry.assignClassToExaminer(examiner.address, CLASS_EE201);
      let [, labels] = await registry.getExaminerClasses(examiner.address);
      expect(labels.length).to.equal(2);

      await registry.removeClassFromExaminer(examiner.address, CLASS_EE201);
      [, labels] = await registry.getExaminerClasses(examiner.address);
      expect(labels.length).to.equal(1);
      expect(labels[0]).to.equal(CLASS_CS101);
    });

    it("should revert when removing unassigned class from examiner", async function () {
      await expect(
        registry.removeClassFromExaminer(examiner.address, CLASS_EE201)
      ).to.be.revertedWithCustomError(registry, "ClassNotAssigned");
    });

    it("should allow admin to deactivate examiner with setUserActive", async function () {
      await registry.setUserActive(examiner.address, false);
      const u = await registry.getUser(examiner.address);
      expect(u.active).to.be.false;

      // Deactivated examiner cannot screen
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Valid reason requesting review.");
      await expect(
        registry.connect(examiner).screenRevaluation(0, true, faculty.address, "")
      ).to.be.revertedWithCustomError(registry, "UserInactive");
    });
  });

  describe("2. Revaluation Window Settings", function () {
    it("should have default window of 7 days", async function () {
      expect(await registry.revaluationWindowDays()).to.equal(7n);
    });

    it("should allow admin to change revaluation window within 1-30 days", async function () {
      await expect(registry.setRevaluationWindow(14))
        .to.emit(registry, "RevaluationWindowChanged")
        .withArgs(14n);
      expect(await registry.revaluationWindowDays()).to.equal(14n);
    });

    it("should revert if window is less than 1 or greater than 30", async function () {
      await expect(registry.setRevaluationWindow(0)).to.be.revertedWithCustomError(registry, "InvalidWindow");
      await expect(registry.setRevaluationWindow(31)).to.be.revertedWithCustomError(registry, "InvalidWindow");
    });

    it("should revert if non-admin tries to change window", async function () {
      await expect(
        registry.connect(examiner).setRevaluationWindow(10)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });
  });

  describe("3. Request Revaluation", function () {
    it("should allow student to submit revaluation request within window", async function () {
      const tx = await registry.connect(student).requestRevaluation(
        EXAM_ID,
        [0, 1],
        "Marks in Math and DSA appear lower than expected."
      );
      await expect(tx).to.emit(registry, "RevaluationRequested");

      const req = await registry.connect(student).getRevaluation(0);
      expect(req.id).to.equal(0n);
      expect(req.student).to.equal(student.address);
      expect(req.status).to.equal(0n); // RevaluationStatus.Submitted
      expect(req.reason).to.equal("Marks in Math and DSA appear lower than expected.");
      expect(req.subjectIndexes[0]).to.equal(0);
      expect(req.subjectIndexes[1]).to.equal(1);
    });

    it("should record transition in history on submit", async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Checking question 4 evaluation.");
      const hist = await registry.connect(student).getRevaluationHistory(0);
      expect(hist.length).to.equal(1);
      expect(hist[0].status).to.equal(0n); // Submitted
      expect(hist[0].actor).to.equal(student.address);
    });

    it("should revert if caller is not an active student", async function () {
      await expect(
        registry.connect(outsider).requestRevaluation(EXAM_ID, [0], "Valid reason for revaluation.")
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("should revert if result is not published", async function () {
      await registry.connect(faculty).uploadResult(ROLL_NO, "DRAFT-EXAM", SUBJECTS, MARKS, MAX_MARKS);
      await expect(
        registry.connect(student).requestRevaluation("DRAFT-EXAM", [0], "Valid reason for revaluation.")
      ).to.be.revertedWithCustomError(registry, "ResultNotPublished");
    });

    it("should revert if result does not exist", async function () {
      await expect(
        registry.connect(student).requestRevaluation("NON-EXISTENT", [0], "Valid reason for revaluation.")
      ).to.be.revertedWithCustomError(registry, "ResultNotFound");
    });

    it("should revert on invalid subject indexes (empty, out-of-range, duplicate)", async function () {
      // Empty
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [], "Valid reason for revaluation.")
      ).to.be.revertedWithCustomError(registry, "InvalidSubjectIndex");

      // Out of range (only 3 subjects: index 0, 1, 2)
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [3], "Valid reason for revaluation.")
      ).to.be.revertedWithCustomError(registry, "InvalidSubjectIndex");

      // Duplicate
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [0, 0], "Valid reason for revaluation.")
      ).to.be.revertedWithCustomError(registry, "InvalidSubjectIndex");
    });

    it("should revert if reason is too short or too long", async function () {
      // Shorter than 10
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [0], "Too short")
      ).to.be.revertedWithCustomError(registry, "InvalidReasonLength");

      // Longer than 200
      const longReason = "A".repeat(201);
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [0], longReason)
      ).to.be.revertedWithCustomError(registry, "InvalidReasonLength");
    });

    it("should revert if revaluation window has expired", async function () {
      // Fast forward past 7 days
      await time.increase(8 * 24 * 3600);
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [0], "Request submitted too late.")
      ).to.be.revertedWithCustomError(registry, "RevaluationWindowClosed");
    });

    it("should revert duplicate open revaluation on same result version", async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "First revaluation request.");
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [1], "Second open revaluation request.")
      ).to.be.revertedWithCustomError(registry, "DuplicateOpenRevaluation");
    });
  });

  describe("4. Revaluation Withdrawal", function () {
    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Initial request to be withdrawn.");
    });

    it("should allow student to withdraw request while Submitted", async function () {
      await expect(registry.connect(student).withdrawRevaluation(0))
        .to.emit(registry, "RevaluationWithdrawn")
        .withArgs(0n);

      const req = await registry.connect(student).getRevaluation(0);
      expect(req.status).to.equal(7n); // RevaluationStatus.Withdrawn

      const hist = await registry.connect(student).getRevaluationHistory(0);
      expect(hist.length).to.equal(2);
      expect(hist[1].status).to.equal(7n);
    });

    it("should revert if non-owner student tries to withdraw", async function () {
      await expect(
        registry.connect(outsider).withdrawRevaluation(0)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("should revert if request is already screened (not in Submitted status)", async function () {
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "");
      await expect(
        registry.connect(student).withdrawRevaluation(0)
      ).to.be.revertedWithCustomError(registry, "InvalidStatusTransition");
    });

    it("should allow student to submit another request after withdrawal within window", async function () {
      await registry.connect(student).withdrawRevaluation(0);
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [1], "Second request after first withdrawn.")
      ).to.not.be.reverted;
    });
  });

  describe("5. Examiner Screening", function () {
    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Request awaiting examiner screening.");
    });

    it("should allow assigned examiner to accept and forward to class faculty", async function () {
      const tx = await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "Forwarded to faculty.");
      await expect(tx)
        .to.emit(registry, "RevaluationScreened")
        .withArgs(0n, examiner.address, true, faculty.address);

      const req = await registry.connect(examiner).getRevaluation(0);
      expect(req.status).to.equal(2n); // RevaluationStatus.WithFaculty
      expect(req.examiner).to.equal(examiner.address);
      expect(req.faculty).to.equal(faculty.address);
      expect(req.examinerNote).to.equal("Forwarded to faculty.");
    });

    it("should allow assigned examiner to reject with mandatory note", async function () {
      const tx = await registry.connect(examiner).screenRevaluation(0, false, ethers.ZeroAddress, "Marks align with standard rubric.");
      await expect(tx)
        .to.emit(registry, "RevaluationScreened")
        .withArgs(0n, examiner.address, false, ethers.ZeroAddress);

      const req = await registry.connect(examiner).getRevaluation(0);
      expect(req.status).to.equal(1n); // RevaluationStatus.Rejected
      expect(req.examinerNote).to.equal("Marks align with standard rubric.");
    });

    it("should revert rejection note if shorter than 10 characters", async function () {
      await expect(
        registry.connect(examiner).screenRevaluation(0, false, ethers.ZeroAddress, "Too short")
      ).to.be.revertedWithCustomError(registry, "InvalidNoteLength");
    });

    it("should revert if examiner is not assigned to student's class", async function () {
      await expect(
        registry.connect(otherExaminer).screenRevaluation(0, true, otherFaculty.address, "")
      ).to.be.revertedWithCustomError(registry, "NotAssignedExaminer");
    });

    it("should revert if forward faculty is not assigned to student's class", async function () {
      await expect(
        registry.connect(examiner).screenRevaluation(0, true, otherFaculty.address, "")
      ).to.be.revertedWithCustomError(registry, "NotAssignedFaculty");
    });

    it("should allow student to submit a new request if rejected", async function () {
      await registry.connect(examiner).screenRevaluation(0, false, ethers.ZeroAddress, "Rejected due to insufficient justification.");
      await expect(
        registry.connect(student).requestRevaluation(EXAM_ID, [1], "Re-submitting for a different subject.")
      ).to.not.be.reverted;
    });
  });

  describe("6. Faculty Review", function () {
    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Student asks for Math mark revaluation.");
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "");
    });

    it("should allow assigned faculty to recommend change with valid revised marks", async function () {
      // Math current marks: 80, propose 88
      const tx = await registry.connect(faculty).submitFacultyReview(
        0,
        true,
        [88],
        "Recounted Question 3 step marks. 8 marks awarded."
      );

      const expectedFullMarks = [88, 85, 90];
      const expectedHash = computeResultHash(ROLL_NO, EXAM_ID, SUBJECTS, expectedFullMarks, MAX_MARKS);

      await expect(tx)
        .to.emit(registry, "RevaluationReviewed")
        .withArgs(0n, faculty.address, true, expectedHash);

      const req = await registry.connect(faculty).getRevaluation(0);
      expect(req.status).to.equal(3n); // RevaluationStatus.FacultyReviewed
      expect(req.proposedHash).to.equal(expectedHash);
      expect(req.facultyRemarks).to.equal("Recounted Question 3 step marks. 8 marks awarded.");
      expect(req.proposedMarks[0]).to.equal(88);
    });

    it("should allow assigned faculty to recommend NO change", async function () {
      const tx = await registry.connect(faculty).submitFacultyReview(
        0,
        false,
        [],
        "Evaluation verified. No errors found in marking."
      );

      await expect(tx)
        .to.emit(registry, "RevaluationReviewed")
        .withArgs(0n, faculty.address, false, ethers.ZeroHash);

      const req = await registry.connect(faculty).getRevaluation(0);
      expect(req.status).to.equal(3n); // RevaluationStatus.FacultyReviewed
      expect(req.proposedHash).to.equal(ethers.ZeroHash);
    });

    it("should revert if unassigned faculty attempts to review", async function () {
      await expect(
        registry.connect(otherFaculty).submitFacultyReview(0, true, [88], "Unauthorized review attempt.")
      ).to.be.revertedWithCustomError(registry, "NotAssignedFaculty");
    });

    it("should revert if proposed mark exceeds maxMarks", async function () {
      await expect(
        registry.connect(faculty).submitFacultyReview(0, true, [105], "Proposed marks exceed maximum.")
      ).to.be.revertedWithCustomError(registry, "MarksExceedMax");
    });

    it("should revert if changeRecommended is true but proposed mark equals current mark", async function () {
      await expect(
        registry.connect(faculty).submitFacultyReview(0, true, [80], "Proposed mark unchanged from original.")
      ).to.be.revertedWithCustomError(registry, "ChangeNotRecommended");
    });

    it("should revert if remarks are shorter than 10 characters", async function () {
      await expect(
        registry.connect(faculty).submitFacultyReview(0, false, [], "Too brief")
      ).to.be.revertedWithCustomError(registry, "InvalidRemarksLength");
    });
  });

  describe("7. Return to Faculty", function () {
    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Student asks for Math mark revaluation.");
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "");
      await registry.connect(faculty).submitFacultyReview(0, true, [88], "Added 8 marks for question 3.");
    });

    it("should allow assigned examiner to return request to faculty with note", async function () {
      const tx = await registry.connect(examiner).returnToFaculty(0, "Please verify if question 3b was also counted.");
      await expect(tx)
        .to.emit(registry, "RevaluationReturned")
        .withArgs(0n, examiner.address);

      const req = await registry.connect(examiner).getRevaluation(0);
      expect(req.status).to.equal(4n); // RevaluationStatus.ReturnedToFaculty
      expect(req.returnCount).to.equal(1);
      expect(req.examinerNote).to.equal("Please verify if question 3b was also counted.");
    });

    it("should revert if examiner returns more than once", async function () {
      await registry.connect(examiner).returnToFaculty(0, "First return clarification request.");
      // Faculty re-reviews
      await registry.connect(faculty).submitFacultyReview(0, true, [89], "Question 3b added 1 more mark.");

      // Second return attempt
      await expect(
        registry.connect(examiner).returnToFaculty(0, "Second return should fail.")
      ).to.be.revertedWithCustomError(registry, "ReturnLimitReached");
    });

    it("should allow faculty to submit review after return", async function () {
      await registry.connect(examiner).returnToFaculty(0, "Please verify question 3b.");
      await expect(
        registry.connect(faculty).submitFacultyReview(0, true, [90], "Verified and updated question 3b.")
      ).to.not.be.reverted;
      const req = await registry.connect(examiner).getRevaluation(0);
      expect(req.status).to.equal(3n); // FacultyReviewed
      expect(req.proposedMarks[0]).to.equal(90);
    });
  });

  describe("8. Finalize Revaluation - Approval Happy Path", function () {
    let expectedNewHash;

    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Revaluation request for Math subject.");
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "Forwarded for faculty assessment.");
      await registry.connect(faculty).submitFacultyReview(0, true, [88], "Marks increased by 8 on re-check.");
      expectedNewHash = computeResultHash(ROLL_NO, EXAM_ID, SUBJECTS, [88, 85, 90], MAX_MARKS);
    });

    it("should approve revaluation, increment version, and record new marks", async function () {
      const tx = await registry.connect(examiner).finalizeRevaluation(
        0,
        true,
        "Approved after thorough academic scrutiny."
      );

      await expect(tx)
        .to.emit(registry, "RevaluationFinalized")
        .withArgs(0n, examiner.address, true, 2, expectedNewHash);

      const req = await registry.connect(examiner).getRevaluation(0);
      expect(req.status).to.equal(5n); // RevaluationStatus.Approved

      // Check new result version is 2
      const [resVer, status] = await registry.connect(student).getResult(ROLL_NO, EXAM_ID);
      expect(resVer.version).to.equal(2);
      expect(resVer.marks[0]).to.equal(88);
      expect(resVer.reason).to.equal("Revaluation #0");
      expect(resVer.resultHash).to.equal(expectedNewHash);

      // Verify old version 1 remains intact
      const v1 = await registry.connect(student).getVersion(ROLL_NO, EXAM_ID, 1);
      expect(v1.version).to.equal(1);
      expect(v1.marks[0]).to.equal(80);

      // Public verification returns true for v2 hash and false for superseded hash
      const oldHash = computeResultHash(ROLL_NO, EXAM_ID, SUBJECTS, MARKS, MAX_MARKS);
      const [v2Valid] = await registry.verifyResult(ROLL_NO, EXAM_ID, expectedNewHash);
      const [v1Valid] = await registry.verifyResult(ROLL_NO, EXAM_ID, oldHash);
      expect(v2Valid).to.be.true;
      expect(v1Valid).to.be.false;
    });

    it("should revert if approval attempted when change was not recommended", async function () {
      // First finalize request 0 as Upheld to close it
      await registry.connect(examiner).finalizeRevaluation(0, false, "Upheld first request.");

      // Now student can create a new request on version 1
      await registry.connect(student).requestRevaluation(EXAM_ID, [1], "Revaluation request for Data Structures.");
      await registry.connect(examiner).screenRevaluation(1, true, faculty.address, "Forwarded to faculty.");
      await registry.connect(faculty).submitFacultyReview(1, false, [], "No change recommended by faculty.");

      await expect(
        registry.connect(examiner).finalizeRevaluation(1, true, "Attempting to approve without change.")
      ).to.be.revertedWithCustomError(registry, "ChangeNotRecommended");
    });

    it("should revert if non-assigned examiner attempts to finalize", async function () {
      await expect(
        registry.connect(otherExaminer).finalizeRevaluation(0, true, "Unauthorized examiner finalize.")
      ).to.be.revertedWithCustomError(registry, "NotAssignedExaminer");
    });

    it("should revert double finalize attempt", async function () {
      await registry.connect(examiner).finalizeRevaluation(0, true, "Approved first time.");
      await expect(
        registry.connect(examiner).finalizeRevaluation(0, true, "Second finalize attempt.")
      ).to.be.revertedWithCustomError(registry, "InvalidStatusTransition");
    });
  });

  describe("9. Finalize Revaluation - Upheld Path", function () {
    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Revaluation request for Math subject.");
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "");
      await registry.connect(faculty).submitFacultyReview(0, false, [], "No change justified after review.");
    });

    it("should uphold original result with no new version created", async function () {
      const tx = await registry.connect(examiner).finalizeRevaluation(
        0,
        false,
        "Original mark confirmed as accurate."
      );

      await expect(tx)
        .to.emit(registry, "RevaluationFinalized")
        .withArgs(0n, examiner.address, false, 1, ethers.ZeroHash);

      const req = await registry.connect(examiner).getRevaluation(0);
      expect(req.status).to.equal(6n); // RevaluationStatus.Upheld

      // Result version should remain 1
      const count = await registry.getVersionCount(ROLL_NO, EXAM_ID);
      expect(count).to.equal(1);
    });
  });

  describe("10. Views and Access Restrictions", function () {
    beforeEach(async function () {
      await registry.connect(student).requestRevaluation(EXAM_ID, [0, 1], "Two subject revaluation request.");
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "Screened and assigned.");
      await registry.connect(faculty).submitFacultyReview(0, true, [86, 92], "Revised marks for Math and DSA.");
    });

    it("should allow student, assigned examiner, assigned faculty, and admin to call getRevaluation", async function () {
      expect((await registry.connect(student).getRevaluation(0)).id).to.equal(0n);
      expect((await registry.connect(examiner).getRevaluation(0)).id).to.equal(0n);
      expect((await registry.connect(faculty).getRevaluation(0)).id).to.equal(0n);
      expect((await registry.connect(admin).getRevaluation(0)).id).to.equal(0n);
    });

    it("should revert getRevaluation for unauthorized outsider", async function () {
      await expect(
        registry.connect(outsider).getRevaluation(0)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("should allow reading subject marks via getRevaluationMarks strictly to involved parties", async function () {
      const [subs, curMarks, maxM, propM] = await registry.connect(examiner).getRevaluationMarks(0);
      expect(subs.length).to.equal(3);
      expect(curMarks[0]).to.equal(80);
      expect(propM[0]).to.equal(86);
      expect(propM[1]).to.equal(92);

      await expect(
        registry.connect(outsider).getRevaluationMarks(0)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("should return student revaluations list via getStudentRevaluations", async function () {
      const list = await registry.connect(student).getStudentRevaluations(student.address);
      expect(list.length).to.equal(1);
      expect(list[0]).to.equal(0n);
    });

    it("should return correct examiner queue with pagination", async function () {
      // Request 0 is currently in FacultyReviewed status
      const [ids, total] = await registry.getExaminerQueue(examiner.address, 3n, 0, 10); // FacultyReviewed
      expect(total).to.equal(1n);
      expect(ids.length).to.equal(1);
      expect(ids[0]).to.equal(0n);

      // Overload without offset/limit
      const idsDefault = await registry["getExaminerQueue(address,uint8)"](examiner.address, 3n);
      expect(idsDefault.length).to.equal(1);
    });

    it("should return correct faculty queue with pagination", async function () {
      // Revert request 0 to ReturnedToFaculty to test faculty queue
      await registry.connect(examiner).returnToFaculty(0, "Needs re-check.");
      const [ids, total] = await registry.getFacultyQueue(faculty.address, 4n, 0, 10); // ReturnedToFaculty
      expect(total).to.equal(1n);
      expect(ids[0]).to.equal(0n);
    });

    it("should allow admin to read all revaluations via getAllRevaluations", async function () {
      const [reqs, total] = await registry.connect(admin).getAllRevaluations(0, 10);
      expect(total).to.equal(1n);
      expect(reqs[0].id).to.equal(0n);

      await expect(
        registry.connect(student).getAllRevaluations(0, 10)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });
  });
});
