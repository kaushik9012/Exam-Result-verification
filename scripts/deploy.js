const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying with account:", deployer.address);

  const Factory = await hre.ethers.getContractFactory("ExamResultRegistry");
  const contract = await Factory.deploy();
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  const chainId = (await hre.ethers.provider.getNetwork()).chainId;
  console.log("ExamResultRegistry deployed to:", address);
  console.log("Chain ID:", chainId.toString());

  // Read the ABI from compiled artifacts
  const artifact = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "artifacts", "contracts", "ExamResultRegistry.sol", "ExamResultRegistry.json"),
      "utf8"
    )
  );

  const config = {
    address: address,
    chainId: Number(chainId),
    abi: artifact.abi,
  };

  const configJson = JSON.stringify(config, null, 2);

  // Write to frontend
  const frontendDir = path.join(__dirname, "..", "frontend", "src", "contracts");
  fs.mkdirSync(frontendDir, { recursive: true });
  fs.writeFileSync(path.join(frontendDir, "ExamResultRegistry.json"), configJson);
  console.log("Frontend config written to frontend/src/contracts/ExamResultRegistry.json");

  // Write to backend
  const backendDir = path.join(__dirname, "..", "backend", "src", "contracts");
  fs.mkdirSync(backendDir, { recursive: true });
  fs.writeFileSync(path.join(backendDir, "ExamResultRegistry.json"), configJson);
  console.log("Backend config written to backend/src/contracts/ExamResultRegistry.json");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
