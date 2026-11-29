import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
});
const words = (value: string) => (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
function countWordEdits(before: string[], after: string[]) {
  if (Math.max(before.length, after.length) > 1500) {
    const counts = (list: string[]) => list.reduce((map, word) => map.set(word, (map.get(word) ?? 0) + 1), new Map<string, number>());
    const a = counts(before), b = counts(after);
    return [...new Set([...a.keys(), ...b.keys()])].reduce((sum, word) => sum + Math.abs((a.get(word) ?? 0) - (b.get(word) ?? 0)), 0);
  }
  let previous = new Uint32Array(after.length + 1);
  for (let j = 0; j <= after.length; j++) previous[j] = j;
  for (let i = 1; i <= before.length; i++) {
    const current = new Uint32Array(after.length + 1);
    current[0] = i;
    for (let j = 1; j <= after.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (before[i - 1] === after[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[after.length];
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const token = request.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anon, { global: { headers: { Authorization: token } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return reply({ error: 'Sign in to save this answer.' }, 401);
  const { answer_id, text } = await request.json();
  if (typeof text !== 'string' || !text.trim() || text.length > 30000) return reply({ error: 'Answer text must be between 1 and 30,000 characters.' }, 400);
  const admin = createClient(url, serviceKey);
  const { data: answer, error } = await admin.from('answers').select('*').eq('id', answer_id).eq('student_id', user.id).single();
  if (error || !answer) return reply({ error: 'Answer not found.' }, 404);
  // Compare with the original OCR baseline so a series of small edits cannot evade review.
  const previous = answer.ocr_text ?? '';
  const oldWords = words(previous);
  const newWords = words(text.trim());
  const changedWords = countWordEdits(oldWords, newWords);
  const changeRatio = changedWords / Math.max(1, oldWords.length);
  // Conservative first-pass triage: material word changes enter the human review queue.
  // A future semantic evaluator can replace this heuristic with rubric-aware checks.
  const newlyFlagged = !answer.edit_flag && changedWords >= 3 && changeRatio >= 0.08;
  const status = newlyFlagged || answer.edit_flag ? 'needs_review' : 'ready';
  const { data: latest } = await admin.from('answer_revisions').select('revision_no').eq('answer_id', answer_id).order('revision_no', { ascending: false }).limit(1).maybeSingle();
  const revisionNo = (latest?.revision_no ?? 0) + 1;
  const { error: updateError } = await admin.from('answers').update({
    student_text: text.trim(), status,
    edit_flag: answer.edit_flag || newlyFlagged,
    edit_flag_reason: newlyFlagged ? `Student edits changed approximately ${changedWords} words (${Math.round(changeRatio * 100)}% of the OCR text).` : answer.edit_flag_reason,
    updated_at: new Date().toISOString(),
  }).eq('id', answer_id);
  if (updateError) return reply({ error: 'Could not save the updated answer.' }, 500);
  const { error: revisionError } = await admin.from('answer_revisions').insert({ answer_id, editor_id: user.id, revision_no: revisionNo, text: text.trim(), changed_words: changedWords });
  if (revisionError) return reply({ error: 'Answer saved, but revision history could not be recorded.' }, 500);
  if (newlyFlagged) {
    const { error: queueError } = await admin.from('evaluation_reviews').insert({ answer_id, queue_reason: `Student made substantive edits after OCR. ${changedWords} word changes detected.` });
    if (queueError) return reply({ error: 'Answer saved, but it could not be added to the review queue.' }, 500);
  }
  return reply({ answer_id, revision_no: revisionNo, changed_words: changedWords, flagged_for_review: answer.edit_flag || newlyFlagged, status });
});
