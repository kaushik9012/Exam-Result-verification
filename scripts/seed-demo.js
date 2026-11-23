const hre = require("hardhat");

async function main() {
  const accounts = await hre.ethers.getSigners();
  const admin = accounts[0];

  // Load deployed contract address
  const fs = require("fs");
  const path = require("path");
  const configPath = path.join(__dirname, "..", "frontend", "src", "contracts", "ExamResultRegistry.json");
  
  if (!fs.existsSync(configPath)) {
    console.error("Contract config not found. Run 'npm run deploy' first.");
    process.exit(1);
  }

  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const contract = await hre.ethers.getContractAt("ExamResultRegistry", config.address, admin);

  console.log("Seeding demo data...\n");

  // Register Faculty
  const faculty1 = accounts[1];
  const faculty2 = accounts[2];
  
  console.log("Registering faculty...");
  let tx = await contract.registerFaculty(
    faculty1.address, "FAC001", "Dr. Rahul Sharma", ["SE-COMP", "TE-COMP"]
  );
  await tx.wait();
  console.log("  FAC001 (Dr. Rahul Sharma) =>", faculty1.address);

  tx = await contract.registerFaculty(
    faculty2.address, "FAC002", "Prof. Anjali Desai", ["FE-COMP", "SE-IT"]
  );
  await tx.wait();
  console.log("  FAC002 (Prof. Anjali Desai) =>", faculty2.address);

  // Register Students
  const student1 = accounts[3];
  const student2 = accounts[4];
  const student3 = accounts[5];

  console.log("\nRegistering students...");
  tx = await contract.registerStudent(student1.address, "COMP2024001", "Amit Patil", "SE-COMP");
  await tx.wait();
  console.log("  COMP2024001 (Amit Patil) =>", student1.address);

  tx = await contract.registerStudent(student2.address, "COMP2024002", "Sneha Kulkarni", "SE-COMP");
  await tx.wait();
  console.log("  COMP2024002 (Sneha Kulkarni) =>", student2.address);

  tx = await contract.registerStudent(student3.address, "IT2024001", "Rohan Joshi", "SE-IT");
  await tx.wait();
  console.log("  IT2024001 (Rohan Joshi) =>", student3.address);

  // Upload and publish a result for student1
  console.log("\nUploading and publishing result for COMP2024001...");
  const subjects = ["DSA", "OS", "DBMS", "DM"];
  const marks = [82, 74, 88, 91];
  const maxMarks = [100, 100, 100, 100];

  tx = await contract.connect(faculty1).uploadResult(
    "COMP2024001", "SEM3-DEC2025", subjects, marks, maxMarks
  );
  await tx.wait();
  console.log("  Draft uploaded");

  tx = await contract.connect(faculty1).publishResult("COMP2024001", "SEM3-DEC2025");
  await tx.wait();
  console.log("  Result published");

  // Upload and publish result for student2
  console.log("\nUploading and publishing result for COMP2024002...");
  tx = await contract.connect(faculty1).uploadResult(
    "COMP2024002", "SEM3-DEC2025", subjects, [76, 85, 79, 68], maxMarks
  );
  await tx.wait();
  tx = await contract.connect(faculty1).publishResult("COMP2024002", "SEM3-DEC2025");
  await tx.wait();
  console.log("  Result published");

  // Request a correction for student1
  console.log("\nRequesting correction for COMP2024001...");
  tx = await contract.connect(faculty1).requestCorrection(
    "COMP2024001", "SEM3-DEC2025",
    subjects, [85, 74, 88, 91], maxMarks,
    "DSA marks corrected from 82 to 85 due to revaluation"
  );
  await tx.wait();
  console.log("  Correction requested");

  console.log("\nSeed data complete.");
  console.log("\nAccounts used:");
  console.log("  Admin:    ", admin.address);
  console.log("  Faculty 1:", faculty1.address);
  console.log("  Faculty 2:", faculty2.address);
  console.log("  Student 1:", student1.address);
  console.log("  Student 2:", student2.address);
  console.log("  Student 3:", student3.address);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
