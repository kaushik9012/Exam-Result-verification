const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Pass/Fail Result Rule & Outcome Verification", function () {
  let registry;
  let admin, faculty, otherFaculty, examiner, otherExaminer, student, otherStudent, outsider;

  const CLASS_A = "CS-A";
  const CLASS_B = "CS-B";
  const EXAM_ID = "SEM3-DEC2025";
  const STU_ROLL = "COMP2024001";
  const STU_ROLL_B = "COMP2024002";

  function computeResultHash(rollNo, examId, subjects, marks, maxMarks, passPercent) {
    const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
      ["string", "string", "string[]", "uint16[]", "uint16[]", "uint8"],
      [rollNo, examId, subjects, marks, maxMarks, passPercent]
    );
    return ethers.keccak256(encoded);
  }

  beforeEach(async function () {
    [admin, faculty, otherFaculty, examiner, otherExaminer, student, otherStudent, outsider] =
      await ethers.getSigners();

    const Factory = await ethers.getContractFactory("ExamResultRegistry");
    registry = await Factory.deploy();
    await registry.waitForDeployment();

    // Register faculty
    await registry.registerFaculty(faculty.address, "FAC-001", "Dr. Turing", [CLASS_A]);
    await registry.registerFaculty(otherFaculty.address, "FAC-002", "Prof. Lovelace", [CLASS_B]);

    // Register examiners
    await registry.registerExaminer(examiner.address, "EXM-001", "Dr. Babbage", [CLASS_A]);
    await registry.registerExaminer(otherExaminer.address, "EXM-002", "Prof. Boole", [CLASS_B]);

    // Register students
    await registry.registerStudent(student.address, STU_ROLL, "Alice Smith", CLASS_A);
    await registry.registerStudent(otherStudent.address, STU_ROLL_B, "Bob Jones", CLASS_B);
  });

  describe("1. Pure Helper: isSubjectPassed boundary tests", function () {
    it("boundary: marks * 100 == maxMarks * passPercent is a pass", async function () {
      // 40/100 at 40%
      expect(await registry.isSubjectPassed(40, 100, 40)).to.equal(true);
      // 30/75 at 40% (30 * 100 = 3000 == 75 * 40)
      expect(await registry.isSubjectPassed(30, 75, 40)).to.equal(true);
    });

    it("boundary: one mark below passing mark is a fail", async function () {
      // 39/100 at 40%
      expect(await registry.isSubjectPassed(39, 100, 40)).to.equal(false);
      // 29/75 at 40%
      expect(await registry.isSubjectPassed(29, 75, 40)).to.equal(false);
    });

    it("zero marks is always a fail regardless of threshold", async function () {
      expect(await registry.isSubjectPassed(0, 100, 40)).to.equal(false);
      expect(await registry.isSubjectPassed(0, 100, 1)).to.equal(false);
      expect(await registry.isSubjectPassed(0, 50, 20)).to.equal(false);
    });

    it("passPercent = 100 requires full marks to pass", async function () {
      expect(await registry.isSubjectPassed(100, 100, 100)).to.equal(true);
      expect(await registry.isSubjectPassed(99, 100, 100)).to.equal(false);
      expect(await registry.isSubjectPassed(50, 50, 100)).to.equal(true);
      expect(await registry.isSubjectPassed(49, 50, 100)).to.equal(false);
    });
  });

  describe("2. Admin passPercent Configuration", function () {
    it("has default passPercent of 40", async function () {
      expect(await registry.passPercent()).to.equal(40);
    });

    it("allows admin to set passPercent in range 1-100 and emits PassPercentChanged", async function () {
      await expect(registry.connect(admin).setPassPercent(50))
        .to.emit(registry, "PassPercentChanged")
        .withArgs(40, 50);
      expect(await registry.passPercent()).to.equal(50);

      await expect(registry.connect(admin).setPassPercent(1))
        .to.emit(registry, "PassPercentChanged")
        .withArgs(50, 1);
      expect(await registry.passPercent()).to.equal(1);

      await expect(registry.connect(admin).setPassPercent(100))
        .to.emit(registry, "PassPercentChanged")
        .withArgs(1, 100);
      expect(await registry.passPercent()).to.equal(100);
    });

    it("reverts if non-admin attempts to set passPercent", async function () {
      await expect(registry.connect(faculty).setPassPercent(50))
        .to.be.revertedWithCustomError(registry, "Unauthorized");
      await expect(registry.connect(student).setPassPercent(50))
        .to.be.revertedWithCustomError(registry, "Unauthorized");
      await expect(registry.connect(examiner).setPassPercent(50))
        .to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("reverts if passPercent is 0 or greater than 100", async function () {
      await expect(registry.connect(admin).setPassPercent(0))
        .to.be.revertedWithCustomError(registry, "InvalidPassPercent");
      await expect(registry.connect(admin).setPassPercent(101))
        .to.be.revertedWithCustomError(registry, "InvalidPassPercent");
    });
  });

  describe("3. View Helper: getOutcome logic & subject failure indexes", function () {
    it("returns overall Pass when all subjects passed", async function () {
      const subs = ["DSA", "OS", "DBMS"];
      const marks = [50, 60, 70];
      const maxMarks = [100, 100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      const [passed, failedCount, failedIndexes] = await registry
        .connect(student)
        .getOutcome(STU_ROLL, EXAM_ID, 1);

      expect(passed).to.equal(true);
      expect(failedCount).to.equal(0);
      expect(failedIndexes.length).to.equal(0);
    });

    it("returns overall Fail when one subject failed with exact failedSubjectIndexes", async function () {
      const subs = ["DSA", "OS", "DBMS"];
      const marks = [50, 39, 70]; // OS fails at 39/100 with default 40%
      const maxMarks = [100, 100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      const [passed, failedCount, failedIndexes] = await registry
        .connect(student)
        .getOutcome(STU_ROLL, EXAM_ID, 1);

      expect(passed).to.equal(false);
      expect(failedCount).to.equal(1);
      expect(failedIndexes.map((x) => Number(x))).to.deep.equal([1]);
    });

    it("returns overall Fail when multiple subjects failed with all failedSubjectIndexes", async function () {
      const subs = ["DSA", "OS", "DBMS", "DM"];
      const marks = [35, 80, 0, 75]; // DSA (0) and DBMS (2) fail
      const maxMarks = [100, 100, 100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      const [passed, failedCount, failedIndexes] = await registry
        .connect(student)
        .getOutcome(STU_ROLL, EXAM_ID, 1);

      expect(passed).to.equal(false);
      expect(failedCount).to.equal(2);
      expect(failedIndexes.map((x) => Number(x))).to.deep.equal([0, 2]);
    });
  });

  describe("4. Preserving passPercent on version changes", function () {
    it("changing passPercent does not alter previously published results", async function () {
      const subs = ["DSA", "OS"];
      const marks = [45, 45]; // Passes at 40%, fails at 50%
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      // Verify version 1 outcome is Pass under 40%
      let outcome = await registry.connect(admin).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(outcome.passed).to.equal(true);

      const v1 = await registry.connect(admin).getVersion(STU_ROLL, EXAM_ID, 1);
      expect(v1.passPercent).to.equal(40);
      const originalHash = v1.resultHash;

      // Admin changes global passPercent to 50%
      await registry.connect(admin).setPassPercent(50);

      // Version 1 outcome, passPercent, and hash remain strictly unchanged
      outcome = await registry.connect(admin).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(outcome.passed).to.equal(true);
      const v1After = await registry.connect(admin).getVersion(STU_ROLL, EXAM_ID, 1);
      expect(v1After.passPercent).to.equal(40);
      expect(v1After.resultHash).to.equal(originalHash);

      // New result published after change adopts 50%
      const exam2 = "FINAL2025";
      await registry.connect(faculty).uploadResult(STU_ROLL, exam2, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, exam2);

      const outcome2 = await registry.connect(admin).getOutcome(STU_ROLL, exam2, 1);
      expect(outcome2.passed).to.equal(false);
      const vExam2 = await registry.connect(admin).getVersion(STU_ROLL, exam2, 1);
      expect(vExam2.passPercent).to.equal(50);
    });

    it("correction inherits superseded version passPercent even if global setting changed", async function () {
      const subs = ["DSA", "OS"];
      const marks = [35, 80]; // Fails under 40%
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      // Admin raises passPercent to 60%
      await registry.connect(admin).setPassPercent(60);

      // Faculty requests correction raising DSA to 45 (passes under 40%, fails under 60%)
      await registry
        .connect(faculty)
        .requestCorrection(STU_ROLL, EXAM_ID, subs, [45, 80], maxMarks, "Correction of calculation error");

      await registry.connect(admin).approveCorrection(0);

      // Version 2 should have inherited original passPercent (40)
      const v2 = await registry.connect(admin).getVersion(STU_ROLL, EXAM_ID, 2);
      expect(v2.passPercent).to.equal(40);

      const outcomeV2 = await registry.connect(admin).getOutcome(STU_ROLL, EXAM_ID, 2);
      expect(outcomeV2.passed).to.equal(true); // 45 >= 40 passes!
    });

    it("revaluation raising marks transitions Fail to Pass in version 2 while version 1 remains Fail", async function () {
      const subs = ["DSA", "OS"];
      const marks = [35, 80]; // Fails under 40%
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      // Version 1 is Fail
      const v1Outcome = await registry.connect(student).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(v1Outcome.passed).to.equal(false);
      expect(v1Outcome.failedCount).to.equal(1);

      // Student requests revaluation on DSA (index 0)
      await registry.connect(student).requestRevaluation(EXAM_ID, [0], "Discrepancy in question 2 mark");

      // Examiner screens and forwards
      await registry.connect(examiner).screenRevaluation(0, true, faculty.address, "Forwarded to faculty");

      // Faculty recommends increase to 45
      await registry.connect(faculty).submitFacultyReview(0, true, [45], "Mark revised after review");

      // Examiner approves
      await registry.connect(examiner).finalizeRevaluation(0, true, "Approved mark revision");

      // Version 1 remains Fail
      const v1Check = await registry.connect(student).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(v1Check.passed).to.equal(false);

      // Version 2 is now Pass
      const v2Check = await registry.connect(student).getOutcome(STU_ROLL, EXAM_ID, 2);
      expect(v2Check.passed).to.equal(true);
      expect(v2Check.failedCount).to.equal(0);
    });
  });

  describe("5. Cryptographic Hash & Verification", function () {
    it("result hash includes passPercent; tampering with passPercent invalidates verification", async function () {
      const subs = ["DSA", "OS"];
      const marks = [75, 80];
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      const correctHash = computeResultHash(STU_ROLL, EXAM_ID, subs, marks, maxMarks, 40);
      const tamperedHash = computeResultHash(STU_ROLL, EXAM_ID, subs, marks, maxMarks, 50);

      const vCorrect = await registry.verifyResult(STU_ROLL, EXAM_ID, correctHash);
      expect(vCorrect.valid).to.equal(true);

      const vTampered = await registry.verifyResult(STU_ROLL, EXAM_ID, tamperedHash);
      expect(vTampered.valid).to.equal(false);
    });

    it("verifyResult is public and never discloses outcome or marks", async function () {
      const subs = ["DSA", "OS"];
      const marks = [20, 20]; // Fail
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);

      const correctHash = computeResultHash(STU_ROLL, EXAM_ID, subs, marks, maxMarks, 40);

      // Outsider verifies
      const res = await registry.connect(outsider).verifyResult(STU_ROLL, EXAM_ID, correctHash);
      expect(res.valid).to.equal(true);
      expect(res.status).to.equal(1); // Published
      expect(res.currentVersion).to.equal(1);
      expect(Number(res.timestamp)).to.be.greaterThan(0);
      // Ensure only 4 return fields exist and outcome is not revealed
      expect(res.length).to.equal(4);
    });

    it("no contract event reveals marks, failed subjects, or Pass/Fail status", async function () {
      const subs = ["DSA", "OS"];
      const marks = [30, 20];
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      const tx = await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);
      const receipt = await tx.wait();

      // Find ResultPublished event
      const pubEvent = receipt.logs.find(
        (log) => log.fragment && log.fragment.name === "ResultPublished"
      );
      expect(pubEvent).to.not.be.undefined;
      // ResultPublished arguments: resultKey, rollNo, examId, version, resultHash, by, timestamp
      expect(pubEvent.args.length).to.equal(7);
      expect(pubEvent.args.rollNo).to.equal(STU_ROLL);
      expect(pubEvent.args.examId).to.equal(EXAM_ID);
      expect(pubEvent.args.version).to.equal(1);
    });
  });

  describe("6. Access Control on getOutcome", function () {
    beforeEach(async function () {
      const subs = ["DSA", "OS"];
      const marks = [75, 80];
      const maxMarks = [100, 100];

      await registry.connect(faculty).uploadResult(STU_ROLL, EXAM_ID, subs, marks, maxMarks);
      await registry.connect(faculty).publishResult(STU_ROLL, EXAM_ID);
    });

    it("student owner can read getOutcome on published result", async function () {
      const outcome = await registry.connect(student).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(outcome.passed).to.equal(true);
    });

    it("other student cannot read getOutcome (reverts Unauthorized)", async function () {
      await expect(
        registry.connect(otherStudent).getOutcome(STU_ROLL, EXAM_ID, 1)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("assigned class faculty can read getOutcome", async function () {
      const outcome = await registry.connect(faculty).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(outcome.passed).to.equal(true);
    });

    it("faculty of another class cannot read getOutcome (reverts Unauthorized)", async function () {
      await expect(
        registry.connect(otherFaculty).getOutcome(STU_ROLL, EXAM_ID, 1)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("assigned class examiner can read getOutcome", async function () {
      const outcome = await registry.connect(examiner).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(outcome.passed).to.equal(true);
    });

    it("examiner of another class cannot read getOutcome (reverts Unauthorized)", async function () {
      await expect(
        registry.connect(otherExaminer).getOutcome(STU_ROLL, EXAM_ID, 1)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("admin can read getOutcome", async function () {
      const outcome = await registry.connect(admin).getOutcome(STU_ROLL, EXAM_ID, 1);
      expect(outcome.passed).to.equal(true);
    });

    it("outsider cannot read getOutcome (reverts Unauthorized)", async function () {
      await expect(
        registry.connect(outsider).getOutcome(STU_ROLL, EXAM_ID, 1)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("student cannot read getOutcome on a Draft result (reverts ResultNotPublished)", async function () {
      const draftExam = "DRAFT-EXAM";
      await registry
        .connect(faculty)
        .uploadResult(STU_ROLL, draftExam, ["DSA"], [75], [100]);

      await expect(
        registry.connect(student).getOutcome(STU_ROLL, draftExam, 1)
      ).to.be.revertedWithCustomError(registry, "ResultNotPublished");
    });
  });
});
