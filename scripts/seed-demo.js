const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const accounts = await hre.ethers.getSigners();
  const admin = accounts[0];

  // Load deployed contract address
  const configPath = path.join(__dirname, "..", "frontend", "src", "contracts", "ExamResultRegistry.json");
  if (!fs.existsSync(configPath)) {
    console.error("Contract config not found. Run 'npm run deploy' first.");
    process.exit(1);
  }

  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const contract = await hre.ethers.getContractAt("ExamResultRegistry", config.address, admin);

  console.log("Seeding demo test data on blockchain and backend...\n");

  // 1. Faculty
  const faculty1 = accounts[1];
  const faculty2 = accounts[2];

  console.log("Checking / Registering faculty...");
  const fac1Wallet = await contract.getWalletById("FAC001");
  if (fac1Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerFaculty(
      faculty1.address, "FAC001", "Dr. Rahul Sharma", ["SE-COMP", "TE-COMP"]
    );
    await tx.wait();
    console.log("  Registered FAC001 (Dr. Rahul Sharma) =>", faculty1.address);
  } else {
    console.log("  FAC001 already registered =>", fac1Wallet);
  }

  const fac2Wallet = await contract.getWalletById("FAC002");
  if (fac2Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerFaculty(
      faculty2.address, "FAC002", "Prof. Anjali Desai", ["FE-COMP", "SE-IT"]
    );
    await tx.wait();
    console.log("  Registered FAC002 (Prof. Anjali Desai) =>", faculty2.address);
  } else {
    console.log("  FAC002 already registered =>", fac2Wallet);
  }

  // 2. Students
  const student1 = accounts[3];
  const student2 = accounts[4];
  const student3 = accounts[5];
  const examiner1 = accounts[6];

  // 2b. Examiner
  console.log("\nChecking / Registering examiner...");
  const exm1Wallet = await contract.getWalletById("EXM001");
  if (exm1Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerExaminer(
      examiner1.address, "EXM001", "Prof. Charles Babbage", ["SE-COMP", "TE-COMP"]
    );
    await tx.wait();
    console.log("  Registered EXM001 (Prof. Charles Babbage) =>", examiner1.address);
  } else {
    console.log("  EXM001 already registered =>", exm1Wallet);
  }

  console.log("\nChecking / Registering students...");
  const stu1Wallet = await contract.getWalletById("COMP2024001");
  if (stu1Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerStudent(student1.address, "COMP2024001", "Amit Patil", "SE-COMP");
    await tx.wait();
    console.log("  Registered COMP2024001 (Amit Patil) =>", student1.address);
  } else {
    console.log("  COMP2024001 already registered =>", stu1Wallet);
  }

  const stu2Wallet = await contract.getWalletById("COMP2024002");
  if (stu2Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerStudent(student2.address, "COMP2024002", "Sneha Kulkarni", "SE-COMP");
    await tx.wait();
    console.log("  Registered COMP2024002 (Sneha Kulkarni) =>", student2.address);
  } else {
    console.log("  COMP2024002 already registered =>", stu2Wallet);
  }

  const stu3Wallet = await contract.getWalletById("IT2024001");
  if (stu3Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerStudent(student3.address, "IT2024001", "Rohan Joshi", "SE-IT");
    await tx.wait();
    console.log("  Registered IT2024001 (Rohan Joshi) =>", student3.address);
  } else {
    console.log("  IT2024001 already registered =>", stu3Wallet);
  }

  const stu4Wallet = await contract.getWalletById("COMP2024003");
  const stu4Target = "0xAEac68eb90757C2219723E2ED6a507a6ca8660d2";
  if (stu4Wallet === hre.ethers.ZeroAddress) {
    const tx = await contract.registerStudent(stu4Target, "COMP2024003", "Kaushik Naik", "SE-COMP");
    await tx.wait();
    console.log("  Registered COMP2024003 (Kaushik Naik) =>", stu4Target);
    const fundTx = await admin.sendTransaction({ to: stu4Target, value: hre.ethers.parseEther("10.0") });
    await fundTx.wait();
    console.log("  Funded COMP2024003 with 10 ETH");
  } else {
    console.log("  COMP2024003 already registered =>", stu4Wallet);
  }

  // 3. Results for Student 1
  const subjects = ["DSA", "OS", "DBMS", "DM"];
  const marks = [82, 74, 88, 91];
  const maxMarks = [100, 100, 100, 100];

  console.log("\nChecking / Uploading examination results...");
  const res1Status = await contract.getResultStatus("COMP2024001", "SEM3-DEC2025");
  if (!res1Status[0]) {
    let tx = await contract.connect(faculty1).uploadResult(
      "COMP2024001", "SEM3-DEC2025", subjects, marks, maxMarks
    );
    await tx.wait();
    console.log("  Draft result uploaded for COMP2024001");

    tx = await contract.connect(faculty1).publishResult("COMP2024001", "SEM3-DEC2025");
    await tx.wait();
    console.log("  Result published on blockchain for COMP2024001");

    // Request correction
    tx = await contract.connect(faculty1).requestCorrection(
      "COMP2024001", "SEM3-DEC2025",
      subjects, [85, 74, 88, 91], maxMarks,
      "DSA marks corrected from 82 to 85 due to revaluation"
    );
    await tx.wait();
    console.log("  Correction request submitted by faculty for COMP2024001 (Pending Admin Approval)");
  } else {
    console.log("  Result for COMP2024001 already exists on-chain");
  }

  // 4. Results for Student 2
  const res2Status = await contract.getResultStatus("COMP2024002", "SEM3-DEC2025");
  if (!res2Status[0]) {
    let tx = await contract.connect(faculty1).uploadResult(
      "COMP2024002", "SEM3-DEC2025", subjects, [76, 85, 79, 68], maxMarks
    );
    await tx.wait();
    tx = await contract.connect(faculty1).publishResult("COMP2024002", "SEM3-DEC2025");
    await tx.wait();
    console.log("  Result published on blockchain for COMP2024002");
  } else {
    console.log("  Result for COMP2024002 already exists on-chain");
  }

  // 4b. Results for Student 3 (COMP2024003)
  const res3Status = await contract.getResultStatus("COMP2024003", "SEM3-DEC2025");
  if (!res3Status[0]) {
    let tx = await contract.connect(faculty1).uploadResult(
      "COMP2024003", "SEM3-DEC2025", subjects, [85, 78, 90, 88], maxMarks
    );
    await tx.wait();
    tx = await contract.connect(faculty1).publishResult("COMP2024003", "SEM3-DEC2025");
    await tx.wait();
    console.log("  Result published on blockchain for COMP2024003");
  } else {
    console.log("  Result for COMP2024003 already exists on-chain");
  }

  // 5. Seed backend authentication DB with demo passwords & emails
  console.log("\nSeeding backend authentication accounts...");
  const backendDb = require("../backend/src/db");
  let bcrypt;
  try {
    bcrypt = require("bcryptjs");
  } catch {
    bcrypt = require("bcrypt");
  }

  const usersToSeed = [
    {
      id: "ADMIN001",
      role: "admin",
      wallet: admin.address,
      email: "admin@institution.edu",
      password: "Admin@1234",
    },
    {
      id: "FAC001",
      role: "faculty",
      wallet: faculty1.address,
      email: "rahul.sharma@example.com",
      password: "Faculty@1234",
    },
    {
      id: "FAC002",
      role: "faculty",
      wallet: faculty2.address,
      email: "anjali.desai@example.com",
      password: "Faculty@1234",
    },
    {
      id: "COMP2024001",
      role: "student",
      wallet: student1.address,
      email: "amit.patil@example.com",
      password: "Student@1234",
    },
    {
      id: "COMP2024002",
      role: "student",
      wallet: student2.address,
      email: "sneha.kulkarni@example.com",
      password: "Student@1234",
    },
    {
      id: "COMP2024003",
      role: "student",
      wallet: "0xAEac68eb90757C2219723E2ED6a507a6ca8660d2",
      email: "kaushiknaik2627@gmail.com",
      password: "Student@1234",
    },
    {
      id: "IT2024001",
      role: "student",
      wallet: student3.address,
      email: "rohan.joshi@example.com",
      password: "Student@1234",
    },
    {
      id: "EXM001",
      role: "examiner",
      wallet: examiner1.address,
      email: "kaushiknaik224@gmail.com",
      password: "Examiner@1234",
    },
  ];

  for (const u of usersToSeed) {
    const hash = bcrypt.hashSync(u.password, 12);
    const existing = backendDb.prepare("SELECT id FROM users WHERE id = ?").get(u.id);
    if (existing) {
      backendDb.prepare(`
        UPDATE users
        SET password_hash = ?,
            role = ?,
            wallet = ?,
            email = ?,
            status = 'Activated',
            failed_attempts = 0,
            locked_until = 0
        WHERE id = ?
      `).run(hash, u.role, u.wallet, u.email, u.id);
      console.log(`  Updated ${u.id} (${u.role}) => password: ${u.password}`);
    } else {
      backendDb.prepare(`
        INSERT INTO users (id, password_hash, role, wallet, email, status, token_version, failed_attempts, locked_until)
        VALUES (?, ?, ?, ?, ?, 'Activated', 1, 0, 0)
      `).run(u.id, hash, u.role, u.wallet, u.email);
      console.log(`  Inserted ${u.id} (${u.role}) => password: ${u.password}`);
    }
  }

  console.log("\n=======================================================");
  console.log("DEMO TEST DATA SEEDING COMPLETE!");
  console.log("=======================================================");
  console.log("Available Accounts to test:");
  console.log("1. ADMIN:");
  console.log("   - ID:       ADMIN001");
  console.log("   - Password: Admin@1234");
  console.log("   - Wallet:   Account #0 (0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266)");
  console.log("2. FACULTY (Dr. Rahul Sharma):");
  console.log("   - ID:       FAC001");
  console.log("   - Password: Faculty@1234");
  console.log("   - Wallet:   Account #1 (0x70997970C51812dc3A010C7d01b50e0d17dc79C8)");
  console.log("   - Classes:  SE-COMP, TE-COMP");
  console.log("3. STUDENT (Amit Patil):");
  console.log("   - Roll No:  COMP2024001");
  console.log("   - Password: Student@1234");
  console.log("   - Wallet:   Account #3 (0x90F79bf6EB2c4f870365E785982E1f101E93b906)");
  console.log("   - Status:   Published result + Pending Correction request");
  console.log("4. STUDENT (Sneha Kulkarni):");
  console.log("   - Roll No:  COMP2024002");
  console.log("   - Password: Student@1234");
  console.log("   - Wallet:   Account #4 (0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65)");
  console.log("5. EXAMINER (Prof. Charles Babbage):");
  console.log("   - ID:       EXM001");
  console.log("   - Password: Examiner@1234");
  console.log("   - Wallet:   Account #6 (0x976EA74026E726554dB657fA54763abd0C3a0aa9)");
  console.log("   - Classes:  SE-COMP, TE-COMP");
  console.log("=======================================================\n");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
