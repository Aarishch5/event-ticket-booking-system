import { getConfig } from '../../config/env.js';
import { AppError } from '../../utils/app-error.js';
import { generateToken } from '../../utils/jwt.js';
import { hashPassword } from '../../utils/password.js';
import { createUser } from './auth.repository.js';
import type { RegisterInput } from './auth.schema.js';

export async function registerUser(data: RegisterInput) {
  const { jwtSecret } = getConfig();

  const passwordHash = await hashPassword(data.password);
  const user = await createUser(data.name, data.email, passwordHash);

  if (!user) {
    throw new AppError(409, 'Email is already registered');
  }

  const token = generateToken(user.id, user.role, jwtSecret);

  return { token, user };
}
