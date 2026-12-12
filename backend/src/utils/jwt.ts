import jwt from 'jsonwebtoken';

export function generateToken(userId: string, role: string, secret: string) {
  return jwt.sign(
    { user_id: userId, role },
    secret,
    { algorithm: 'HS256', expiresIn: '24h' },
  );
}
