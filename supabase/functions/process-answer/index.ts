import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
});

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const visionKey = Deno.env.get('GOOGLE_CLOUD_VISION_API_KEY');
  const token = request.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anon, { global: { headers: { Authorization: token } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return reply({ error: 'Sign in to process this answer.' }, 401);
  const { answer_id } = await request.json();
  const admin = createClient(url, serviceKey);
  const { data: answer, error } = await admin.from('answers').select('*').eq('id', answer_id).eq('student_id', user.id).single();
  if (error || !answer) return reply({ error: 'Answer not found.' }, 404);
  if (!answer.mime_type.startsWith('image/')) {
    await admin.from('answers').update({ status: 'ocr_failed' }).eq('id', answer_id);
    return reply({ error: 'PDF upload is saved, but OCR currently supports image files only.' }, 422);
  }
  if (!visionKey) return reply({ error: 'OCR is not configured yet. Add GOOGLE_CLOUD_VISION_API_KEY to Supabase secrets.' }, 503);

  await admin.from('answers').update({ status: 'ocr_processing' }).eq('id', answer_id);
  try {
    const { data: file, error: downloadError } = await admin.storage.from('answer-files').download(answer.file_path);
    if (downloadError || !file) throw new Error('Could not read the uploaded answer file.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
    const content = btoa(binary);
    const visionResponse = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(visionKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [{ image: { content }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }] }] }),
    });
    const result = await visionResponse.json();
    if (!visionResponse.ok || result.responses?.[0]?.error) throw new Error(result.responses?.[0]?.error?.message ?? 'OCR provider request failed.');
    const annotation = result.responses?.[0]?.fullTextAnnotation;
    const text = annotation?.text?.trim() ?? '';
    const paragraphs = (annotation?.pages ?? []).flatMap((page: any) => page.blocks ?? []).flatMap((block: any) => block.paragraphs ?? []);
    const confidenceValues = paragraphs.map((paragraph: any) => paragraph.confidence).filter((value: unknown) => typeof value === 'number');
    const confidence = confidenceValues.length ? confidenceValues.reduce((sum: number, value: number) => sum + value, 0) / confidenceValues.length : null;
    const status = text ? 'ready' : 'ocr_failed';
    const { error: updateError } = await admin.from('answers').update({ ocr_text: text, student_text: text, ocr_confidence: confidence, status }).eq('id', answer_id);
    if (updateError) throw updateError;
    if (text) await admin.from('answer_revisions').insert({ answer_id, editor_id: user.id, revision_no: 1, text, changed_words: 0 });
    return reply({ answer_id, text, confidence, status });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'OCR could not process this image.';
    await admin.from('answers').update({ status: 'ocr_failed' }).eq('id', answer_id);
    return reply({ error: message }, 502);
  }
});
