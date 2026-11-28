'use strict';

const { ethers } = require('ethers');
const cfg = require('../backend/src/contracts/ExamResultRegistry.json');
const db = require('../backend/src/db');
let bcrypt;
try { bcrypt = require('bcrypt'); } catch { bcrypt = require('bcryptjs'); }

async function seed() {
  const provider = new ethers.JsonRpcProvider('http://127.0.0.1:8545');
  const adminSigner = new ethers.Wallet('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', provider);
  const contract = new ethers.Contract(cfg.address, cfg.abi, adminSigner);

  console.log('Seeding on-chain users...');
  let n = await provider.getTransactionCount(adminSigner.address, 'latest');
  
  // Faculty
  const tx1 = await contract.registerFaculty('0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'FAC001', 'Dr. Rahul Sharma', ['SE-COMP'], { nonce: n++ });
  await tx1.wait();
  
  // Examiner
  const tx2 = await contract.registerExaminer('0x976EA74026E726554dB657fA54763abd0C3a0aa9', 'EXM001', 'Prof. Charles Babbage', ['SE-COMP'], { nonce: n++ });
  await tx2.wait();
  
  // Student
  const tx3 = await contract.registerStudent('0x90F79bf6EB2c4f870365E785982E1f101E93b906', 'COMP2024001', 'Amit Patil', 'SE-COMP', { nonce: n++ });
  await tx3.wait();

  console.log('Seeding DB users...');
  const facPass = bcrypt.hashSync('Faculty@1234', 12);
  const exmPass = bcrypt.hashSync('Examiner@1234', 12);
  const stuPass = bcrypt.hashSync('Student@1234', 12);

  db.prepare(`
    INSERT INTO users (id, role, email, wallet, password_hash, status)
    VALUES ('FAC001', 'faculty', 'kaushiknaik2627@gmail.com', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', ?, 'Activated')
    ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, status = 'Activated'
  `).run(facPass);

  db.prepare(`
    INSERT INTO users (id, role, email, wallet, password_hash, status)
    VALUES ('EXM001', 'examiner', 'examiner@institution.edu', '0x976EA74026E726554dB657fA54763abd0C3a0aa9', ?, 'Activated')
    ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, status = 'Activated'
  `).run(exmPass);

  db.prepare(`
    INSERT INTO users (id, role, email, wallet, password_hash, status)
    VALUES ('COMP2024001', 'student', 'amit.patil@institution.edu', '0x90F79bf6EB2c4f870365E785982E1f101E93b906', ?, 'Activated')
    ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, status = 'Activated'
  `).run(stuPass);

  console.log('Seed complete!');
}

seed().catch(console.error);
