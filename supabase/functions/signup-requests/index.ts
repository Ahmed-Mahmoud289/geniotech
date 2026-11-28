import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ADMIN_EMAIL = 'geniotech2232@gmail.com';
const DOMAIN = 'geniotech.app';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]!);
const emailOf = (username: string) => `${username}@${DOMAIN}`;
const tokenHash = async (token: string) => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
};
const newToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
};
const errorResponse = (error: string, status = 400) => json({ error }, status);

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return errorResponse('method-not-allowed', 405);
  if (Number(req.headers.get('content-length') || 0) > 16000) return errorResponse('request-too-large', 413);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return errorResponse('server-not-configured', 500);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const removePendingUser = async (userId: string) => {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) console.error('Could not clean up pending signup account', error);
  };
  try {
    const body = await req.json();
    const action = String(body.action ?? '');

    if (action === 'register') {
      const username = String(body.username ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const role = String(body.role ?? '');
      const name = String(body.name ?? '').trim();
      const email = String(body.email ?? '').trim().toLowerCase();
      const age = role === 'student' ? Number(body.age) : null;
      const children = Array.isArray(body.children)
        ? [...new Set(body.children.map((child: unknown) => String(child).trim().toLowerCase()).filter(Boolean))]
        : [];
      const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);

      if (!/^[a-z0-9._-]{3,30}$/.test(username) || password.length < 8 || password.length > 128 || !name || name.length > 100 || !validEmail || email.length > 254 || children.length > 20
        || !['student', 'parent', 'teacher'].includes(role)
        || (role === 'student' && (!Number.isInteger(age) || age < 4 || age > 18))
        || (role === 'parent' && (!children.length || children.some(child => !/^[a-z0-9._-]{3,30}$/.test(child))))) {
        return errorResponse('invalid-input');
      }
      const mailerUrl = Deno.env.get('APPROVAL_MAILER_URL');
      const mailerSecret = Deno.env.get('APPROVAL_MAILER_SECRET');
      const siteUrl = Deno.env.get('SITE_URL');
      let validMailSettings = false;
      try {
        const mailer = new URL(mailerUrl || '');
        const site = new URL(siteUrl || '');
        validMailSettings = mailer.protocol === 'https:' && mailer.hostname === 'script.google.com'
          && !!mailerSecret
          && (site.protocol === 'https:' || (site.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(site.hostname)));
      } catch (error) {
        validMailSettings = false;
      }
      if (!validMailSettings || !mailerUrl || !mailerSecret || !siteUrl) {
        console.error('Signup email settings are missing or invalid.');
        return errorResponse('approval-email-failed', 500);
      }

      const [{ data: existingProfile, error: profileLookupError }, { data: existingRequest, error: requestLookupError }] = await Promise.all([
        admin.from('profiles').select('id').eq('username', username).maybeSingle(),
        admin.from('signup_requests').select('id, user_id, status, expires_at').eq('username', username).maybeSingle(),
      ]);
      if (profileLookupError || requestLookupError) {
        console.error('Signup username lookup failed', profileLookupError ?? requestLookupError);
        return errorResponse('signup-failed', 500);
      }
      if (existingProfile) return errorResponse('username-taken', 409);
      if (existingRequest) {
        const expired = existingRequest.status === 'pending' && new Date(existingRequest.expires_at).getTime() <= Date.now();
        if (!expired) return errorResponse('username-taken', 409);
        const { error: expiredDeleteError } = await admin.auth.admin.deleteUser(existingRequest.user_id);
        if (expiredDeleteError) {
          console.error('Expired pending signup could not be removed', expiredDeleteError);
          return errorResponse('signup-failed', 500);
        }
      }

      const token = newToken();
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: emailOf(username),
        password,
        email_confirm: false,
        user_metadata: { contact_email: email },
      });
      if (createError || !created.user) {
        console.error('Pending auth account creation failed', createError);
        return errorResponse(createError?.message.toLowerCase().includes('already') ? 'username-taken' : 'signup-failed', 400);
      }

      const { error: insertError } = await admin.from('signup_requests').insert({
        user_id: created.user.id,
        username,
        full_name: name,
        contact_email: email,
        role,
        age,
        child_usernames: children,
        approval_token_hash: await tokenHash(token),
      });
      if (insertError) {
        await removePendingUser(created.user.id);
        console.error('Pending signup request could not be saved', insertError);
        return errorResponse(insertError.code === '23505' ? 'username-taken' : 'signup-failed', 400);
      }

      try {
        const approvalUrl = new URL(siteUrl);
        approvalUrl.searchParams.set('approve', token);
        const link = approvalUrl.toString();
        const details = [
          `Name: ${name}`,
          `Username: ${username}`,
          `Role: ${role}`,
          `Contact email: ${email}`,
          ...(age ? [`Age: ${age}`] : []),
          ...(children.length ? [`Student usernames: ${children.join(', ')}`] : []),
        ];
        const response = await fetch(mailerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            secret: mailerSecret,
            to: ADMIN_EMAIL,
            subject: `Approve Geniotech ${role} signup: ${username}`,
            text: `A new account is waiting for your approval.\n\n${details.join('\n')}\n\nReview and approve or reject this request:\n${link}\n\nThis one-time link expires in 48 hours.`,
            html: `<p>A new account is waiting for your approval.</p><ul>${details.map(detail => `<li>${escapeHtml(detail)}</li>`).join('')}</ul><p><a href="${escapeHtml(link)}">Review this signup</a></p><p>This one-time link expires in 48 hours.</p>`,
          }),
        });
        const mailResult = await response.json().catch(() => null);
        if (!response.ok || mailResult?.ok !== true) throw new Error('Approval mailer rejected the message.');
      } catch (mailError) {
        await removePendingUser(created.user.id);
        console.error('Approval email could not be sent', String((mailError as Error).message ?? 'mail delivery failure'));
        return errorResponse('approval-email-failed', 502);
      }
      return json({ ok: true });
    }

    const token = String(body.token ?? '');
    if (!/^[a-f0-9]{64}$/.test(token)) return errorResponse('invalid-or-expired-token', 404);
    const hash = await tokenHash(token);
    const { data: request, error: requestError } = await admin.from('signup_requests').select('*')
      .eq('approval_token_hash', hash)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (requestError) {
      console.error('Signup approval lookup failed', requestError);
      return errorResponse('approval-failed', 500);
    }
    if (!request) return errorResponse('invalid-or-expired-token', 404);

    if (action === 'preview') {
      let childrenValid = true;
      if (request.role === 'parent') {
        const { data: children, error: childrenError } = await admin.from('profiles').select('username, role')
          .in('username', request.child_usernames);
        if (childrenError) {
          console.error('Parent signup child lookup failed', childrenError);
          return errorResponse('approval-failed', 500);
        }
        const existingChildren = children || [];
        childrenValid = existingChildren.length === request.child_usernames.length
          && existingChildren.every(child => child.role === 'student');
      }
      return json({
        name: request.full_name,
        username: request.username,
        role: request.role,
        email: request.contact_email,
        age: request.age,
        children: request.child_usernames,
        childrenValid,
      });
    }

    if (action === 'reject') {
      const { error } = await admin.auth.admin.deleteUser(request.user_id);
      if (error) {
        console.error('Signup rejection failed', error);
        return errorResponse('approval-failed', 500);
      }
      return json({ ok: true, status: 'rejected' });
    }

    if (action !== 'approve') return errorResponse('unknown-action');
    let childIds: string[] = [];
    if (request.role === 'parent') {
      const { data: children, error: childrenError } = await admin.from('profiles').select('id, username, role')
        .in('username', request.child_usernames);
      if (childrenError) {
        console.error('Parent signup child lookup failed', childrenError);
        return errorResponse('approval-failed', 500);
      }
      const existingChildren = children || [];
      if (existingChildren.length !== request.child_usernames.length || existingChildren.some(child => child.role !== 'student'))
        return errorResponse('children-not-found', 409);
      childIds = existingChildren.map(child => child.id);
    }

    const { error: profileError } = await admin.from('profiles').upsert({
      id: request.user_id,
      username: request.username,
      full_name: request.full_name,
      role: request.role,
      age: request.role === 'student' ? request.age : null,
    }, { onConflict: 'id' });
    if (profileError) {
      console.error('Approved profile could not be created', profileError);
      return errorResponse(profileError.code === '23505' ? 'username-taken' : 'approval-failed', 409);
    }

    if (childIds.length) {
      const { error: linkError } = await admin.from('parent_students').upsert(
        childIds.map(studentId => ({ parent_id: request.user_id, student_id: studentId })),
        { onConflict: 'parent_id,student_id', ignoreDuplicates: true },
      );
      if (linkError) {
        console.error('Approved parent-child links could not be saved', linkError);
        return errorResponse('approval-failed', 500);
      }
    }

    const { error: confirmError } = await admin.auth.admin.updateUserById(request.user_id, { email_confirm: true });
    if (confirmError) {
      console.error('Approved auth account could not be enabled', confirmError);
      return errorResponse('approval-failed', 500);
    }
    const { data: approved, error: approvalError } = await admin.from('signup_requests').update({
      status: 'approved', approval_token_hash: null,
    }).eq('id', request.id).eq('status', 'pending').eq('approval_token_hash', hash).select('id').maybeSingle();
    if (approvalError || !approved) {
      console.error('Signup approval could not be finalized', approvalError);
      return errorResponse('approval-failed', 500);
    }
    return json({ ok: true, status: 'approved' });
  } catch (error) {
    console.error('Signup request handler failed', error);
    return errorResponse('request-failed', 500);
  }
});
