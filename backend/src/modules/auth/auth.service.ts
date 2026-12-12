import { getConfig } from '../../config/env.js';
import { AppError } from '../../utils/app-error.js';
import { generateToken } from '../../utils/jwt.js';
import { hashPassword, comparePassword } from '../../utils/password.js';

import { createUser, findUserByEmail } from './auth.repository.js';
import type { RegisterInput, LoginInput } from './auth.schema.js';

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

export async function loginUser(data: LoginInput) {
  const { jwtSecret } = getConfig();

  const user = await findUserByEmail(data.email);

  if (!user || !(await comparePassword(data.password, user.password_hash))) {
    throw new AppError(401, 'Invalid email or password');
  }

  const token = generateToken(user.id, user.role, jwtSecret);

  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      created_at: user.created_at,
    },
  };
}
