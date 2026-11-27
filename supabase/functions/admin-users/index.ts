// Edge Function: only an admin can delete users. New accounts use signup-requests.
// Deploy:  supabase functions deploy admin-users
// The service-role key stays on the server (Supabase injects it automatically).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: me } = await admin.from('profiles').select('role').eq('id', user.id).single();
    if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403);

    const body = await req.json();

    if (body.action === 'delete') {
      if (body.id === user.id) return json({ error: 'cannot-delete-self' }, 400);
      const { error } = await admin.auth.admin.deleteUser(String(body.id)); // profile rows cascade
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    if (body.action === 'create') return json({ error: 'self-signup-required' }, 403);
    return json({ error: 'unknown-action' }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
