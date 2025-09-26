import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

const JWT_SECRET = "your-secret-key"; // In production, use environment variable

export function signToken(payload: any) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "24h" });
}

export function verifyToken(token: string) {
  return jwt.verify(token, JWT_SECRET);
}

export async function hashPassword(password: string) {
  return await bcrypt.hash(password, 10);
}

export async function comparePassword(password: string, hashedPassword: string) {
  return await bcrypt.compare(password, hashedPassword);
}
