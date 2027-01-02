import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { batch, queryOne } from '@/lib/db/client';
import { SQL_NOW } from '@/lib/db/sqlite-dialect';
import { requireApiHost } from '@/lib/auth/api-auth';
import { isReviewUser } from '@/lib/review-user';
import { verifyPassword, hashPassword, checkPasswordStrength } from '@/lib/password';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiHost();
    if (auth.error) return auth.error;
    const user = auth.user;
    // Every reviewer shares this account, so none of them can lock the others out.
    if (isReviewUser(user.id)) {
      return NextResponse.json({ error: "The sample account's password can't be changed." }, { status: 403 });
    }

    const { rateLimit } = await import('@/lib/rate-limit');
    const { success: rateLimitOk } = await rateLimit(`change-password:${user.id}`, {
      max: 5,
      windowSeconds: 900,
    });
    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Too many password change attempts. Please wait and try again.' },
        { status: 429 }
      );
    }

    const body = await request.json();
    const { currentPassword, newPassword } = body;

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
      return NextResponse.json(
        { error: 'Current password and new password are required' },
        { status: 400 }
      );
    }

    // Check password strength
    const strength = checkPasswordStrength(newPassword);
    if (!strength.valid) {
      return NextResponse.json(
        { error: 'Password too weak', feedback: strength.feedback },
        { status: 400 }
      );
    }

    // Get the admin user's current password hash
    const adminUser = await queryOne<{ id: string; password: string }>(
      'SELECT id, password FROM admin_users WHERE id = $1',
      [user.id]
    );

    if (!adminUser) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    // Verify current password
    const isValid = await verifyPassword(currentPassword, adminUser.password);
    if (!isValid) {
      return NextResponse.json(
        { error: 'Current password is incorrect' },
        { status: 401 }
      );
    }

    // Hash and save new password
    const hashedPassword = await hashPassword(newPassword);
    const currentSession = (await cookies()).get('sealsend_session')?.value ?? '';
    // Sign out every other device, so a stolen session does not outlive the password.
    await batch([
      { text: `UPDATE admin_users SET password = $1, updated_at = ${SQL_NOW} WHERE id = $2`, params: [hashedPassword, user.id] },
      { text: "DELETE FROM user_sessions WHERE user_id = $1 AND user_role = 'admin' AND session_token <> $2", params: [user.id, currentSession] },
    ]);

    return NextResponse.json({
      success: true,
      message: 'Password updated successfully'
    });
  } catch (error) {
    console.error('Change password error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
