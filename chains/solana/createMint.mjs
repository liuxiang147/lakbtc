/**
 * 在 Solana 上发行 LAK（SPL Token-2022）
 *
 * 依赖（未写入 package.json，按需安装）：
 *   npm i @solana/web3.js @solana/spl-token
 *
 * 环境变量：
 *   SOLANA_RPC_URL      节点地址（默认 devnet）
 *   SOLANA_KEYPAIR      授权私钥 JSON 数组文件路径
 *   SPL_DECIMALS        精度（默认 9）
 *   SPL_INITIAL_SUPPLY  创世发行量（默认 6300000）
 *   TREASURY            金库地址（默认使用授权账户自身）
 *
 * 运行：node chains/solana/createMint.mjs
 */
import fs from "node:fs";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";

const rpc = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const decimals = Number(process.env.SPL_DECIMALS || 9);
const supply = Number(process.env.SPL_INITIAL_SUPPLY || 6_300_000);

const secret = JSON.parse(fs.readFileSync(process.env.SOLANA_KEYPAIR, "utf8"));
const authority = Keypair.fromSecretKey(Uint8Array.from(secret));
const connection = new Connection(rpc, "confirmed");

const treasury = process.env.TREASURY ? new PublicKey(process.env.TREASURY) : authority.publicKey;

console.log("网络      :", rpc);
console.log("授权账户  :", authority.publicKey.toBase58());
console.log("金库      :", treasury.toBase58());

const mint = await createMint(
  connection,
  authority,
  authority.publicKey, // mint authority
  authority.publicKey, // freeze authority（合规冻结）
  decimals,
  undefined,
  undefined,
  TOKEN_2022_PROGRAM_ID
);
console.log("✔ LAK Mint 创建成功:", mint.toBase58());

const ata = await getOrCreateAssociatedTokenAccount(
  connection,
  authority,
  mint,
  treasury,
  undefined,
  undefined,
  undefined,
  TOKEN_2022_PROGRAM_ID
);

const amount = BigInt(Math.round(supply * 10 ** decimals));
const sig = await mintTo(
  connection,
  authority,
  mint,
  ata.address,
  authority,
  amount,
  undefined,
  undefined,
  TOKEN_2022_PROGRAM_ID
);

console.log("✔ 创世发行完成:", supply, "LAK");
console.log("  金库 ATA :", ata.address.toBase58());
console.log("  交易签名 :", sig);
console.log("\n下一步：spl-token initialize-metadata", mint.toBase58(), "LAK LAK https://lakbtc.com/assets/img/lak-logo.svg");
console.log("      把 mint/freeze authority 移交 Squads 多签");
