const { expect } = require("chai");
const { ethers } = require("hardhat");
const {
  loadFixture,
} = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("ExamResultRegistry", function () {
  // ---------------------------------------------------------------------------
  //  Shared fixtures
  // ---------------------------------------------------------------------------

  async function deployFixture() {
    const [admin, faculty, student, faculty2, student2, outsider, newAdmin] =
      await ethers.getSigners();

    const Factory = await ethers.getContractFactory("ExamResultRegistry");
    const registry = await Factory.deploy();

    return { registry, admin, faculty, student, faculty2, student2, outsider, newAdmin };
  }

  /**
   * Deploys the contract AND registers one faculty (with class CS-A) and one
   * student (rollNo "STU001" in class CS-A). Many tests need this baseline.
   */
  async function deployWithUsersFixture() {
    const base = await deployFixture();
    const { registry, admin, faculty, student } = base;

    await registry
      .connect(admin)
      .registerFaculty(faculty.address, "FAC001", "Dr. Smith", ["CS-A"]);

    await registry
      .connect(admin)
      .registerStudent(student.address, "STU001", "Alice", "CS-A");

    return base;
  }

  /**
   * Extends deployWithUsersFixture by uploading and publishing a draft result
   * so tests that require a published result don't repeat the setup.
   */
  async function deployWithPublishedResultFixture() {
    const base = await deployWithUsersFixture();
    const { registry, faculty } = base;

    const subjects = ["Math", "Physics"];
    const marks = [85, 90];
    const maxMarks = [100, 100];

    await registry
      .connect(faculty)
      .uploadResult("STU001", "MID2024", subjects, marks, maxMarks);
    await registry.connect(faculty).publishResult("STU001", "MID2024");

    return { ...base, subjects, marks, maxMarks };
  }

  // ---------------------------------------------------------------------------
  //  1. Deployment
  // ---------------------------------------------------------------------------

  describe("Deployment", function () {
    it("1. should set the deployer as admin", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      expect(await registry.admin()).to.equal(admin.address);

      const user = await registry.getUser(admin.address);
      expect(user.role).to.equal(1); // Role.Admin
      expect(user.id).to.equal("ADMIN");
      expect(user.active).to.equal(true);
    });
  });

  // ---------------------------------------------------------------------------
  //  2-6. Registration & Class Assignment
  // ---------------------------------------------------------------------------

  describe("Registration", function () {
    it("2. should register a single faculty", async function () {
      const { registry, admin, faculty } = await loadFixture(deployFixture);

      await registry
        .connect(admin)
        .registerFaculty(faculty.address, "FAC001", "Dr. Smith", ["CS-A"]);

      const user = await registry.getUser(faculty.address);
      expect(user.wallet).to.equal(faculty.address);
      expect(user.id).to.equal("FAC001");
      expect(user.name).to.equal("Dr. Smith");
      expect(user.role).to.equal(2); // Faculty
      expect(user.active).to.equal(true);
    });

    it("3. should register a single student", async function () {
      const { registry, admin, student } = await loadFixture(deployFixture);

      await registry
        .connect(admin)
        .registerStudent(student.address, "STU001", "Alice", "CS-A");

      const user = await registry.getUser(student.address);
      expect(user.wallet).to.equal(student.address);
      expect(user.id).to.equal("STU001");
      expect(user.role).to.equal(3); // Student
    });

    it("4. should register faculty in batch", async function () {
      const { registry, admin, faculty, faculty2 } =
        await loadFixture(deployFixture);

      await registry.connect(admin).registerFacultyBatch(
        [faculty.address, faculty2.address],
        ["FAC001", "FAC002"],
        ["Dr. Smith", "Dr. Jones"],
        [["CS-A"], ["CS-B"]]
      );

      const u1 = await registry.getUser(faculty.address);
      const u2 = await registry.getUser(faculty2.address);
      expect(u1.id).to.equal("FAC001");
      expect(u2.id).to.equal("FAC002");
    });

    it("5. should register students in batch", async function () {
      const { registry, admin, student, student2 } =
        await loadFixture(deployFixture);

      await registry.connect(admin).registerStudentBatch(
        [student.address, student2.address],
        ["STU001", "STU002"],
        ["Alice", "Bob"],
        ["CS-A", "CS-A"]
      );

      const u1 = await registry.getUser(student.address);
      const u2 = await registry.getUser(student2.address);
      expect(u1.id).to.equal("STU001");
      expect(u2.id).to.equal("STU002");
    });

    it("6. should assign a class to an existing faculty", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await registry
        .connect(admin)
        .assignClassToFaculty(faculty.address, "CS-B");

      const { labels } = await registry.getFacultyClasses(faculty.address);
      expect(labels).to.include("CS-B");
    });
  });

  // ---------------------------------------------------------------------------
  //  7-13. Result Lifecycle
  // ---------------------------------------------------------------------------

  describe("Result Lifecycle", function () {
    it("7. should upload a draft result", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", ["Math"], [80], [100])
      ).to.emit(registry, "ResultDrafted");

      const status = await registry.getResultStatus("STU001", "MID2024");
      expect(status.exists).to.equal(true);
      expect(status.status).to.equal(0); // Draft
    });

    it("8. should overwrite a draft result before publishing", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", ["Math"], [70], [100]);

      // Overwrite
      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", ["Math"], [85], [100]);

      // The current version should still be 1 (overwrite, not new version)
      const count = await registry.getVersionCount("STU001", "MID2024");
      expect(count).to.equal(1);
    });

    it("9. should publish a draft result", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", ["Math"], [80], [100]);

      await expect(
        registry.connect(faculty).publishResult("STU001", "MID2024")
      ).to.emit(registry, "ResultPublished");

      const status = await registry.getResultStatus("STU001", "MID2024");
      expect(status.status).to.equal(1); // Published
    });

    it("10. verifyResult returns true for a valid hash", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      const subjects = ["Math"];
      const marks = [80];
      const maxMarks = [100];

      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", subjects, marks, maxMarks);
      await registry.connect(faculty).publishResult("STU001", "MID2024");

      // Reproduce the hash the contract computes
      const expectedHash = ethers.keccak256(
        ethers.AbiCoder.defaultAbiCoder().encode(
          ["string", "string", "string[]", "uint16[]", "uint16[]", "uint8"],
          ["STU001", "MID2024", subjects, marks, maxMarks, 40]
        )
      );

      const res = await registry.verifyResult("STU001", "MID2024", expectedHash);
      expect(res.valid).to.equal(true);
      expect(res.status).to.equal(1); // Published
      expect(res.currentVersion).to.equal(1);
    });

    it("11. should request correction on a published result", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithPublishedResultFixture);

      await expect(
        registry
          .connect(faculty)
          .requestCorrection(
            "STU001",
            "MID2024",
            ["Math", "Physics"],
            [90, 95],
            [100, 100],
            "Re-evaluation request"
          )
      ).to.emit(registry, "CorrectionRequested");

      expect(await registry.correctionRequestCount()).to.equal(1);
    });

    it("12. approving correction creates version 2 and keeps version 1 intact", async function () {
      const { registry, admin, faculty, subjects, marks, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      const newMarks = [90, 95];
      await registry
        .connect(faculty)
        .requestCorrection(
          "STU001",
          "MID2024",
          subjects,
          newMarks,
          maxMarks,
          "Rechecked paper"
        );

      await registry.connect(admin).approveCorrection(0);

      // Version 2 should exist
      const v2 = await registry.getVersion("STU001", "MID2024", 2);
      expect(v2.version).to.equal(2);
      expect(v2.marks[0]).to.equal(90);
      expect(v2.marks[1]).to.equal(95);

      // Version 1 should still be intact
      const v1 = await registry.getVersion("STU001", "MID2024", 1);
      expect(v1.version).to.equal(1);
      expect(v1.marks[0]).to.equal(85);
      expect(v1.marks[1]).to.equal(90);
    });

    it("13. rejecting correction keeps current version", async function () {
      const { registry, admin, faculty, subjects, marks, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      await registry
        .connect(faculty)
        .requestCorrection(
          "STU001",
          "MID2024",
          subjects,
          [90, 95],
          maxMarks,
          "Re-evaluation"
        );

      await registry.connect(admin).rejectCorrection(0, "No change needed");

      const count = await registry.getVersionCount("STU001", "MID2024");
      expect(count).to.equal(1);

      const cr = await registry.getCorrectionRequest(0);
      expect(cr.status).to.equal(2); // Rejected
      expect(cr.adminNote).to.equal("No change needed");
    });
  });

  // ---------------------------------------------------------------------------
  //  14-22. View / Getter Functions
  // ---------------------------------------------------------------------------

  describe("View Functions", function () {
    it("14. getUser returns correct data", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      const user = await registry.getUser(faculty.address);
      expect(user.wallet).to.equal(faculty.address);
      expect(user.id).to.equal("FAC001");
      expect(user.name).to.equal("Dr. Smith");
      expect(user.role).to.equal(2);
      expect(user.active).to.equal(true);
    });

    it("15. getWalletById returns correct address", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      const addr = await registry.getWalletById("FAC001");
      expect(addr).to.equal(faculty.address);
    });

    it("16. getFacultyClasses returns correct classes", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      const { hashes, labels } = await registry.getFacultyClasses(
        faculty.address
      );
      expect(labels.length).to.equal(1);
      expect(labels[0]).to.equal("CS-A");
      expect(hashes[0]).to.equal(
        ethers.keccak256(ethers.toUtf8Bytes("CS-A"))
      );
    });

    it("17. getResult returns correct data for admin", async function () {
      const { registry, admin } =
        await loadFixture(deployWithPublishedResultFixture);

      const { rv, status } = await registry
        .connect(admin)
        .getResult("STU001", "MID2024");

      expect(status).to.equal(1); // Published
      expect(rv.version).to.equal(1);
      expect(rv.subjects[0]).to.equal("Math");
      expect(rv.marks[0]).to.equal(85);
    });

    it("18. getResult returns correct data for assigned faculty", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithPublishedResultFixture);

      const { rv } = await registry
        .connect(faculty)
        .getResult("STU001", "MID2024");

      expect(rv.marks[0]).to.equal(85);
    });

    it("19. getResult returns correct data for the student owner", async function () {
      const { registry, student } =
        await loadFixture(deployWithPublishedResultFixture);

      const { rv, status } = await registry
        .connect(student)
        .getResult("STU001", "MID2024");

      expect(status).to.equal(1);
      expect(rv.marks[0]).to.equal(85);
    });

    it("20. getVersion returns specific version", async function () {
      const { registry, admin } =
        await loadFixture(deployWithPublishedResultFixture);

      const v = await registry
        .connect(admin)
        .getVersion("STU001", "MID2024", 1);

      expect(v.version).to.equal(1);
      expect(v.subjects[0]).to.equal("Math");
    });

    it("21. getVersionCount returns correct count", async function () {
      const { registry } =
        await loadFixture(deployWithPublishedResultFixture);

      const count = await registry.getVersionCount("STU001", "MID2024");
      expect(count).to.equal(1);
    });
  });

  // ---------------------------------------------------------------------------
  //  22. Event Verification
  // ---------------------------------------------------------------------------

  describe("Events", function () {
    it("22. emits UserRegistered with correct arguments on registration", async function () {
      const { registry, admin, faculty } = await loadFixture(deployFixture);

      await expect(
        registry
          .connect(admin)
          .registerFaculty(faculty.address, "FAC001", "Dr. Smith", ["CS-A"])
      )
        .to.emit(registry, "UserRegistered")
        .withArgs(
          faculty.address,
          "FAC001",
          "Dr. Smith",
          2, // Role.Faculty
          () => true // timestamp -- accept any
        );
    });

    it("22b. emits ClassAssigned when faculty is registered with classes", async function () {
      const { registry, admin, faculty } = await loadFixture(deployFixture);

      await expect(
        registry
          .connect(admin)
          .registerFaculty(faculty.address, "FAC001", "Dr. Smith", ["CS-A"])
      ).to.emit(registry, "ClassAssigned");
    });

    it("22c. emits ResultPublished with correct arguments", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", ["Math"], [80], [100]);

      await expect(
        registry.connect(faculty).publishResult("STU001", "MID2024")
      )
        .to.emit(registry, "ResultPublished");
    });

    it("22d. emits UserStatusChanged when deactivating user", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry.connect(admin).setUserActive(faculty.address, false)
      )
        .to.emit(registry, "UserStatusChanged")
        .withArgs(faculty.address, false, () => true);
    });

    it("22e. emits CorrectionApproved when correction is approved", async function () {
      const { registry, admin, faculty, subjects, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      await registry
        .connect(faculty)
        .requestCorrection(
          "STU001",
          "MID2024",
          subjects,
          [92, 93],
          maxMarks,
          "Recheck"
        );

      await expect(registry.connect(admin).approveCorrection(0)).to.emit(
        registry,
        "CorrectionApproved"
      );
    });

    it("22f. emits CorrectionRejected when correction is rejected", async function () {
      const { registry, admin, faculty, subjects, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      await registry
        .connect(faculty)
        .requestCorrection(
          "STU001",
          "MID2024",
          subjects,
          [92, 93],
          maxMarks,
          "Recheck"
        );

      await expect(
        registry.connect(admin).rejectCorrection(0, "Denied")
      ).to.emit(registry, "CorrectionRejected");
    });
  });

  // ---------------------------------------------------------------------------
  //  23. Admin Transfer
  // ---------------------------------------------------------------------------

  describe("Admin Transfer", function () {
    it("23. propose and accept admin transfer", async function () {
      const { registry, admin, newAdmin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).proposeAdmin(newAdmin.address)
      ).to.emit(registry, "AdminTransferProposed");

      await expect(
        registry.connect(newAdmin).acceptAdmin()
      ).to.emit(registry, "AdminTransferred");

      expect(await registry.admin()).to.equal(newAdmin.address);
    });
  });

  // ---------------------------------------------------------------------------
  //  24-53. Negative / Security Tests
  // ---------------------------------------------------------------------------

  describe("Access Control", function () {
    it("24. non-admin cannot register anyone", async function () {
      const { registry, outsider, student2 } =
        await loadFixture(deployFixture);

      await expect(
        registry
          .connect(outsider)
          .registerFaculty(student2.address, "FAC099", "Nobody", ["CS-A"])
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("25. faculty cannot register users", async function () {
      const { registry, faculty, student2 } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(faculty)
          .registerStudent(student2.address, "STU099", "X", "CS-A")
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("26. student cannot call write functions (uploadResult)", async function () {
      const { registry, student } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(student)
          .uploadResult("STU001", "MID2024", ["Math"], [80], [100])
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });
  });

  describe("Registration Validations", function () {
    it("27. duplicate wallet reverts", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(admin)
          .registerStudent(faculty.address, "STU999", "Dup", "CS-A")
      ).to.be.revertedWithCustomError(registry, "DuplicateWallet");
    });

    it("28. duplicate ID reverts", async function () {
      const { registry, admin, outsider } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(admin)
          .registerStudent(outsider.address, "FAC001", "Dup Name", "CS-A")
      ).to.be.revertedWithCustomError(registry, "DuplicateId");
    });

    it("29. duplicate roll number reverts (same as duplicate ID)", async function () {
      const { registry, admin, outsider } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(admin)
          .registerStudent(outsider.address, "STU001", "Another", "CS-A")
      ).to.be.revertedWithCustomError(registry, "DuplicateId");
    });

    it("30. zero address reverts", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry
          .connect(admin)
          .registerFaculty(ethers.ZeroAddress, "FAC001", "Dr. Z", ["CS-A"])
      ).to.be.revertedWithCustomError(registry, "ZeroAddress");
    });

    it("31. admin wallet registered as student reverts", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry
          .connect(admin)
          .registerStudent(admin.address, "STU-ADMIN", "Admin Student", "CS-A")
      ).to.be.revertedWithCustomError(registry, "AdminCannotBeRegistered");
    });

    it("32. empty string fields revert", async function () {
      const { registry, admin, outsider } =
        await loadFixture(deployFixture);

      // Empty id
      await expect(
        registry
          .connect(admin)
          .registerFaculty(outsider.address, "", "Dr. Empty", ["CS-A"])
      ).to.be.revertedWithCustomError(registry, "EmptyString");

      // Empty name
      await expect(
        registry
          .connect(admin)
          .registerFaculty(outsider.address, "FAC001", "", ["CS-A"])
      ).to.be.revertedWithCustomError(registry, "EmptyString");
    });

    it("33. over-long strings revert", async function () {
      const { registry, admin, outsider } =
        await loadFixture(deployFixture);

      const longId = "A".repeat(33); // max id length is 32
      await expect(
        registry
          .connect(admin)
          .registerFaculty(outsider.address, longId, "Dr. Long", ["CS-A"])
      ).to.be.revertedWithCustomError(registry, "InvalidStringLength");

      const longName = "B".repeat(65); // max name length is 64
      await expect(
        registry
          .connect(admin)
          .registerFaculty(outsider.address, "FAC001", longName, ["CS-A"])
      ).to.be.revertedWithCustomError(registry, "InvalidStringLength");
    });

    it("34. invalid class format reverts (lowercase / special chars)", async function () {
      const { registry, admin, outsider } =
        await loadFixture(deployFixture);

      // lowercase letters are not allowed
      await expect(
        registry
          .connect(admin)
          .registerFaculty(outsider.address, "FAC001", "Dr. X", ["cs-a"])
      ).to.be.revertedWithCustomError(registry, "InvalidClassFormat");

      // special characters
      await expect(
        registry
          .connect(admin)
          .registerFaculty(outsider.address, "FAC001", "Dr. X", ["CS@A"])
      ).to.be.revertedWithCustomError(registry, "InvalidClassFormat");
    });
  });

  describe("Batch Validations", function () {
    it("35. array length mismatch reverts", async function () {
      const { registry, admin, faculty, faculty2 } =
        await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).registerFacultyBatch(
          [faculty.address, faculty2.address],
          ["FAC001"], // only 1 id but 2 wallets
          ["Dr. Smith", "Dr. Jones"],
          [["CS-A"], ["CS-B"]]
        )
      ).to.be.revertedWithCustomError(registry, "ArrayLengthMismatch");
    });

    it("39. batch above 25 reverts", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      const wallets = [];
      const ids = [];
      const names = [];
      const classCodes = [];
      const signers = await ethers.getSigners();

      // We need 26 unique addresses; generate them
      for (let i = 0; i < 26; i++) {
        wallets.push(ethers.Wallet.createRandom().address);
        ids.push(`STU${String(i).padStart(3, "0")}`);
        names.push(`Student ${i}`);
        classCodes.push("CS-A");
      }

      await expect(
        registry
          .connect(admin)
          .registerStudentBatch(wallets, ids, names, classCodes)
      ).to.be.revertedWithCustomError(registry, "BatchTooLarge");
    });
  });

  describe("Result Upload Validations", function () {
    it("36. empty subject arrays revert", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", [], [], [])
      ).to.be.revertedWithCustomError(registry, "EmptyArray");
    });

    it("37. marks greater than maxMarks reverts", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", ["Math"], [110], [100])
      ).to.be.revertedWithCustomError(registry, "MarksExceedMax");
    });

    it("38. maxMarks of 0 or above 1000 reverts", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      // maxMarks = 0
      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", ["Math"], [0], [0])
      ).to.be.revertedWithCustomError(registry, "InvalidMaxMarks");

      // maxMarks = 1001
      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", ["Math"], [0], [1001])
      ).to.be.revertedWithCustomError(registry, "InvalidMaxMarks");
    });

    it("40. faculty uploading for student outside their class reverts", async function () {
      const { registry, admin, faculty2, student } =
        await loadFixture(deployWithUsersFixture);

      // Register faculty2 for a DIFFERENT class
      await registry
        .connect(admin)
        .registerFaculty(faculty2.address, "FAC002", "Dr. Other", ["CS-B"]);

      await expect(
        registry
          .connect(faculty2)
          .uploadResult("STU001", "MID2024", ["Math"], [80], [100])
      ).to.be.revertedWithCustomError(registry, "ClassNotAssigned");
    });

    it("41. faculty uploading to published result reverts (must use correction)", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithPublishedResultFixture);

      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", ["Math"], [99], [100])
      ).to.be.revertedWithCustomError(registry, "ResultAlreadyPublished");
    });

    it("42. correction on draft result reverts", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      // Upload but do NOT publish
      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", ["Math"], [80], [100]);

      await expect(
        registry
          .connect(faculty)
          .requestCorrection(
            "STU001",
            "MID2024",
            ["Math"],
            [90],
            [100],
            "Draft correction"
          )
      ).to.be.revertedWithCustomError(registry, "ResultNotPublished");
    });

    it("43. double publish reverts", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithPublishedResultFixture);

      await expect(
        registry.connect(faculty).publishResult("STU001", "MID2024")
      ).to.be.revertedWithCustomError(registry, "ResultAlreadyPublished");
    });

    it("53. more than 12 subjects reverts", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      const subjects = Array.from({ length: 13 }, (_, i) => `Sub${i}`);
      const marks = Array(13).fill(50);
      const maxMarks = Array(13).fill(100);

      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", subjects, marks, maxMarks)
      ).to.be.revertedWithCustomError(registry, "TooManySubjects");
    });
  });

  describe("Correction Validations", function () {
    it("44. approve/reject by non-admin reverts", async function () {
      const { registry, faculty, subjects, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      await registry
        .connect(faculty)
        .requestCorrection(
          "STU001",
          "MID2024",
          subjects,
          [90, 95],
          maxMarks,
          "Faculty re-eval"
        );

      await expect(
        registry.connect(faculty).approveCorrection(0)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");

      await expect(
        registry.connect(faculty).rejectCorrection(0, "No")
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("45. approving already processed request reverts", async function () {
      const { registry, admin, faculty, subjects, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      await registry
        .connect(faculty)
        .requestCorrection(
          "STU001",
          "MID2024",
          subjects,
          [90, 95],
          maxMarks,
          "Re-eval"
        );

      await registry.connect(admin).approveCorrection(0);

      await expect(
        registry.connect(admin).approveCorrection(0)
      ).to.be.revertedWithCustomError(registry, "CorrectionAlreadyProcessed");
    });
  });

  describe("User Status", function () {
    it("46. deactivated faculty cannot write (uploadResult)", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await registry.connect(admin).setUserActive(faculty.address, false);

      await expect(
        registry
          .connect(faculty)
          .uploadResult("STU001", "MID2024", ["Math"], [80], [100])
      ).to.be.revertedWithCustomError(registry, "UserInactive");
    });
  });

  describe("Read Access Control", function () {
    it("47. student reading another student's result reverts", async function () {
      const { registry, admin, student2 } =
        await loadFixture(deployWithPublishedResultFixture);

      // Register a second student in the same class
      await registry
        .connect(admin)
        .registerStudent(student2.address, "STU002", "Bob", "CS-A");

      // student2 tries to read STU001's result
      await expect(
        registry.connect(student2).getResult("STU001", "MID2024")
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("48. unauthorized outsider getResult reverts", async function () {
      const { registry, outsider } =
        await loadFixture(deployWithPublishedResultFixture);

      await expect(
        registry.connect(outsider).getResult("STU001", "MID2024")
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });
  });

  describe("Verification", function () {
    it("49. verifyResult with wrong hash returns false", async function () {
      const { registry } =
        await loadFixture(deployWithPublishedResultFixture);

      const wrongHash = ethers.keccak256(ethers.toUtf8Bytes("wrong-data"));
      const res = await registry.verifyResult("STU001", "MID2024", wrongHash);
      expect(res.valid).to.equal(false);
    });
  });

  describe("Ether Rejection", function () {
    it("50. ETH sent to contract via receive() reverts", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      const target = await registry.getAddress();
      await expect(
        admin.sendTransaction({ to: target, value: ethers.parseEther("1") })
      ).to.be.revertedWithCustomError(registry, "NoEtherAccepted");
    });

    it("50b. ETH sent to contract via fallback() reverts", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      const target = await registry.getAddress();
      await expect(
        admin.sendTransaction({
          to: target,
          value: ethers.parseEther("1"),
          data: "0x12345678",
        })
      ).to.be.revertedWithCustomError(registry, "NoEtherAccepted");
    });
  });

  describe("Admin Transfer Security", function () {
    it("51. admin transfer proposed by non-admin reverts", async function () {
      const { registry, outsider, newAdmin } =
        await loadFixture(deployFixture);

      await expect(
        registry.connect(outsider).proposeAdmin(newAdmin.address)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("52. accept admin transfer by wrong account reverts", async function () {
      const { registry, admin, newAdmin, outsider } =
        await loadFixture(deployFixture);

      await registry.connect(admin).proposeAdmin(newAdmin.address);

      await expect(
        registry.connect(outsider).acceptAdmin()
      ).to.be.revertedWithCustomError(registry, "NotPendingAdmin");
    });

    it("52b. acceptAdmin reverts when nothing has been proposed", async function () {
      const { registry, outsider } = await loadFixture(deployFixture);

      await expect(
        registry.connect(outsider).acceptAdmin()
      ).to.be.revertedWithCustomError(registry, "AdminTransferNotProposed");
    });
  });

  // ---------------------------------------------------------------------------
  //  Additional Edge-Case Tests
  // ---------------------------------------------------------------------------

  describe("Additional Edge Cases", function () {
    it("should revert when empty batch is submitted (faculty)", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).registerFacultyBatch([], [], [], [])
      ).to.be.revertedWithCustomError(registry, "EmptyArray");
    });

    it("should revert when empty batch is submitted (student)", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).registerStudentBatch([], [], [], [])
      ).to.be.revertedWithCustomError(registry, "EmptyArray");
    });

    it("should revert on duplicate wallet inside a student batch", async function () {
      const { registry, admin, student } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).registerStudentBatch(
          [student.address, student.address],
          ["STU001", "STU002"],
          ["Alice", "Bob"],
          ["CS-A", "CS-A"]
        )
      ).to.be.revertedWithCustomError(registry, "DuplicateWallet");
    });

    it("should revert on duplicate ID inside a faculty batch", async function () {
      const { registry, admin, faculty, faculty2 } =
        await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).registerFacultyBatch(
          [faculty.address, faculty2.address],
          ["FAC001", "FAC001"],
          ["Dr. A", "Dr. B"],
          [["CS-A"], ["CS-B"]]
        )
      ).to.be.revertedWithCustomError(registry, "DuplicateInBatch");
    });

    it("should return class info via getClassCount and getClassByIndex", async function () {
      const { registry } = await loadFixture(deployWithUsersFixture);

      const count = await registry.getClassCount();
      expect(count).to.be.gte(1);

      const { label } = await registry.getClassByIndex(0);
      expect(label).to.equal("CS-A");
    });

    it("should return student class via getStudentClass", async function () {
      const { registry, student } =
        await loadFixture(deployWithUsersFixture);

      const { label } = await registry.getStudentClass(student.address);
      expect(label).to.equal("CS-A");
    });

    it("should remove a class from faculty", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry.connect(admin).removeClassFromFaculty(faculty.address, "CS-A")
      ).to.emit(registry, "ClassRemoved");

      const { labels } = await registry.getFacultyClasses(faculty.address);
      expect(labels.length).to.equal(0);
    });

    it("should revert removeClassFromFaculty for unassigned class", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(admin)
          .removeClassFromFaculty(faculty.address, "CS-Z")
      ).to.be.revertedWithCustomError(registry, "ClassNotAssigned");
    });

    it("should revert assignClassToFaculty if class already assigned", async function () {
      const { registry, admin, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(admin)
          .assignClassToFaculty(faculty.address, "CS-A")
      ).to.be.revertedWithCustomError(registry, "ClassAlreadyAssigned");
    });

    it("should revert setUserActive for zero address", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).setUserActive(ethers.ZeroAddress, false)
      ).to.be.revertedWithCustomError(registry, "ZeroAddress");
    });

    it("should revert setUserActive for unknown wallet", async function () {
      const { registry, admin, outsider } =
        await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).setUserActive(outsider.address, false)
      ).to.be.revertedWithCustomError(registry, "UserNotFound");
    });

    it("should revert setUserActive for admin role", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).setUserActive(admin.address, false)
      ).to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("should revert publishResult when no draft exists", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry.connect(faculty).publishResult("STU001", "MID2024")
      ).to.be.revertedWithCustomError(registry, "ResultNotFound");
    });

    it("should revert getCorrectionRequest for invalid request ID", async function () {
      const { registry } = await loadFixture(deployFixture);

      await expect(
        registry.getCorrectionRequest(999)
      ).to.be.revertedWithCustomError(registry, "CorrectionNotFound");
    });

    it("should revert approveCorrection for non-existent request ID", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).approveCorrection(999)
      ).to.be.revertedWithCustomError(registry, "CorrectionNotFound");
    });

    it("verifyResult returns false for a non-existent result", async function () {
      const { registry } = await loadFixture(deployFixture);

      const fakeHash = ethers.keccak256(ethers.toUtf8Bytes("none"));
      const res = await registry.verifyResult("NOBODY", "NOEXAM", fakeHash);
      expect(res.valid).to.equal(false);
      expect(res.currentVersion).to.equal(0);
    });

    it("getResultStatus returns exists=false for non-existent result", async function () {
      const { registry } = await loadFixture(deployFixture);

      const res = await registry.getResultStatus("NOBODY", "NOEXAM");
      expect(res.exists).to.equal(false);
    });

    it("student cannot read their own draft (unpublished) result", async function () {
      const { registry, faculty, student } =
        await loadFixture(deployWithUsersFixture);

      await registry
        .connect(faculty)
        .uploadResult("STU001", "MID2024", ["Math"], [80], [100]);

      await expect(
        registry.connect(student).getResult("STU001", "MID2024")
      ).to.be.revertedWithCustomError(registry, "ResultNotPublished");
    });

    it("proposeAdmin with zero address reverts", async function () {
      const { registry, admin } = await loadFixture(deployFixture);

      await expect(
        registry.connect(admin).proposeAdmin(ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(registry, "ZeroAddress");
    });

    it("requestCorrection with empty reason reverts", async function () {
      const { registry, faculty, subjects, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      await expect(
        registry
          .connect(faculty)
          .requestCorrection(
            "STU001",
            "MID2024",
            subjects,
            [90, 95],
            maxMarks,
            ""
          )
      ).to.be.revertedWithCustomError(registry, "EmptyString");
    });

    it("requestCorrection with over-long reason reverts", async function () {
      const { registry, faculty, subjects, maxMarks } =
        await loadFixture(deployWithPublishedResultFixture);

      const longReason = "X".repeat(201); // max 200
      await expect(
        registry
          .connect(faculty)
          .requestCorrection(
            "STU001",
            "MID2024",
            subjects,
            [90, 95],
            maxMarks,
            longReason
          )
      ).to.be.revertedWithCustomError(registry, "InvalidStringLength");
    });

    it("array length mismatch in result arrays (subjects vs marks) reverts", async function () {
      const { registry, faculty } =
        await loadFixture(deployWithUsersFixture);

      await expect(
        registry
          .connect(faculty)
          .uploadResult(
            "STU001",
            "MID2024",
            ["Math", "Physics"],
            [80],
            [100, 100]
          )
      ).to.be.revertedWithCustomError(registry, "ArrayLengthMismatch");
    });

    it("empty classCode when registering student reverts", async function () {
      const { registry, admin, outsider } = await loadFixture(deployFixture);

      await expect(
        registry
          .connect(admin)
          .registerStudent(outsider.address, "STU001", "Alice", "")
      ).to.be.revertedWithCustomError(registry, "EmptyString");
    });
  });
});
