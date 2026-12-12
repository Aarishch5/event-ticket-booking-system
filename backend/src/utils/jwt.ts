import jwt from 'jsonwebtoken';

export interface TokenPayload {
  user_id: string;
  role: 'user' | 'admin';
}

export function generateToken(userId: string, role: string, secret: string) {
  return jwt.sign(
    { user_id: userId, role },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: '24h',
    },
  );
}

export function verifyToken(token: string, secret: string): TokenPayload {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });

  if (
    typeof payload === 'string' ||
    typeof payload.user_id !== 'string' ||
    !payload.user_id.trim() ||
    (payload.role !== 'user' && payload.role !== 'admin') ||
    typeof payload.exp !== 'number'
  ) {
    throw new jwt.JsonWebTokenError('Invalid token claims');
  }

  return {
    user_id: payload.user_id,
    role: payload.role,
  };
}
