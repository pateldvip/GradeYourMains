import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const config = window.ANSWERFOLIO_CONFIG ?? {};
const $ = (id) => document.getElementById(id);
const toast = $('toast');
let client = null;
let currentUser = null;
let currentRole = null;
let currentAnswerId = null;
let selectedFile = null;
let toastTimer;

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3800);
}
function authMessage(message, isError = false) {
  $('authMessage').textContent = message;
  $('authMessage').style.color = isError ? '#a45d4d' : '#7b8675';
}
document.querySelectorAll('[data-password-target]').forEach(toggle => {
  toggle.addEventListener('click', () => {
    const input = $(toggle.dataset.passwordTarget);
    const showingPassword = input.type === 'password';
    input.type = showingPassword ? 'text' : 'password';
    toggle.textContent = showingPassword ? 'Hide' : 'Show';
    toggle.setAttribute('aria-label', `${showingPassword ? 'Hide' : 'Show'} password`);
    toggle.setAttribute('aria-pressed', String(showingPassword));
  });
});
$('signupForm').addEventListener('reset', () => {
  $('signupPassword').type = 'password';
  const toggle = document.querySelector('[data-password-target="signupPassword"]');
  toggle.textContent = 'Show';
  toggle.setAttribute('aria-label', 'Show password');
  toggle.setAttribute('aria-pressed', 'false');
});
function setAuthed(yes) {
  $('authCard').hidden = yes;
  $('appSection').hidden = !yes;
  $('signOutBtn').hidden = !yes;
  $('userLabel').textContent = yes ? currentUser.email : '';
}
function prettyStatus(status) {
  return ({ uploaded: 'Uploaded', ocr_processing: 'Reading text', needs_review: 'Needs review', ready: 'Ready', ocr_failed: 'OCR issue' })[status] ?? status;
}
function showUpload() {
  $('historyView').hidden = true;
  $('staffView').hidden = true;
  $('staffView').replaceChildren();
  $('workspace').hidden = false;
  $('uploadCard').hidden = false;
  $('reviewCard').hidden = true;
  $('crumbTitle').textContent = 'New submission';
  currentAnswerId = null;
  selectedFile = null;
  $('fileInput').value = '';
  $('fileRow').classList.remove('visible');
  $('submitBtn').disabled = true;
  $('question').value = '';
  $('wordCount').textContent = '0 / 500';
}
function displayAnswer(answer) {
  currentAnswerId = answer.id;
  $('workspace').hidden = false;
  $('historyView').hidden = true;
  $('staffView').hidden = true;
  $('uploadCard').hidden = true;
  $('reviewCard').hidden = false;
  $('answerText').value = answer.student_text ?? answer.ocr_text ?? '';
  $('ocrStatus').textContent = answer.ocr_text ? `Text extracted from ${answer.file_name}. Please review it before saving.` : `Upload stored as ${answer.file_name}. Add the answer text below if OCR could not read it.`;
  $('reviewWarning').hidden = !answer.edit_flag;
  $('reviewWarning').textContent = answer.edit_flag ? 'Your changes have been added to the evaluator review queue. You can continue editing while your submission remains available.' : '';
  $('crumbTitle').textContent = 'Review answer';
}
function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function loadProfile() {
  const { data, error } = await client.from('profiles').select('role,display_name').eq('id', currentUser.id).single();
  if (error) throw error;
  currentRole = data.role;
  $('userLabel').textContent = `${data.display_name || currentUser.email} · ${currentRole}`;
  $('reviewQueueBtn').hidden = !['evaluator', 'admin'].includes(currentRole);
  $('reviewQueueBtn').textContent = currentRole === 'admin' ? 'All uploads' : 'Review queue';
}
async function activateUser(user) {
  currentUser = user;
  if (!user) {
    currentRole = null;
    setAuthed(false);
    return;
  }
  try {
    await loadProfile();
    setAuthed(true);
    showUpload();
  } catch (error) {
    authMessage(error.message || 'Could not load your profile.', true);
  }
}

async function uploadAnswer() {
  if (!selectedFile || !currentUser) return;
  const button = $('submitBtn');
  button.disabled = true;
  button.textContent = 'Uploading…';
  const safeName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const extension = selectedFile.name.split('.').pop().toLowerCase();
  const mimeType = selectedFile.type || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' })[extension];
  if (!mimeType) { notify('Could not identify this file type.'); button.disabled = false; return; }
  const path = `${currentUser.id}/${crypto.randomUUID()}_${safeName}`;
  const { error: storageError } = await client.storage.from('answer-files').upload(path, selectedFile, { contentType: mimeType, upsert: false });
  if (storageError) {
    notify(`Upload failed: ${storageError.message}`);
    button.disabled = false;
    button.innerHTML = 'Save answer <svg viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
    return;
  }
  const { data: answer, error: insertError } = await client.from('answers').insert({
    student_id: currentUser.id,
    file_path: path,
    file_name: selectedFile.name,
    mime_type: mimeType,
    question_context: $('question').value.trim(),
  }).select().single();
  if (insertError) {
    await client.storage.from('answer-files').remove([path]);
    notify(`Could not create answer record: ${insertError.message}`);
    button.disabled = false;
    button.innerHTML = 'Save answer <svg viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
    return;
  }
  currentAnswerId = answer.id;
  displayAnswer(answer);
  $('ocrStatus').textContent = 'Upload saved. OCR is reading your answer…';
  notify('Upload saved. Extracting text…');
  const { data: ocrData, error: ocrError } = await client.functions.invoke('process-answer', { body: { answer_id: answer.id } });
  if (ocrError || ocrData?.error) {
    const reason = ocrData?.error || ocrError?.message || 'OCR could not process this file.';
    $('ocrStatus').textContent = reason;
    $('answerText').value = '';
    notify('Your upload is saved. You can enter or correct the text here.');
  } else {
    $('answerText').value = ocrData.text || '';
    $('ocrStatus').textContent = ocrData.text ? 'Text extracted. Review it and correct any OCR mistakes.' : 'No text found. Try a clearer scan or enter the answer manually.';
    if (ocrData.confidence !== null && ocrData.confidence !== undefined) $('ocrStatus').textContent += ` OCR confidence: ${Math.round(ocrData.confidence * 100)}%.`;
  }
}

async function saveAnswerEdit() {
  if (!currentAnswerId) return;
  const text = $('answerText').value.trim();
  if (!text) { notify('Add the answer text before saving.'); return; }
  const button = $('saveEditBtn');
  button.disabled = true;
  button.textContent = 'Saving…';
  const { data, error } = await client.functions.invoke('save-answer-edit', { body: { answer_id: currentAnswerId, text } });
  button.disabled = false;
  button.textContent = 'Save reviewed answer';
  if (error || data?.error) { notify(data?.error || error.message); return; }
  if (data.flagged_for_review) {
    $('reviewWarning').hidden = false;
    $('reviewWarning').textContent = 'Your answer has substantive changes from the OCR draft and is in the evaluator review queue.';
    notify('Saved and flagged for evaluator review.');
  } else notify('Your reviewed answer is saved.');
}

async function showHistory() {
  $('workspace').hidden = true;
  $('staffView').hidden = true;
  $('historyView').hidden = false;
  $('crumbTitle').textContent = 'My answers';
  $('historyView').replaceChildren(node('div', 'empty-state', 'Loading your answers…'));
  const { data, error } = await client.from('answers').select('id,file_name,question_context,status,edit_flag,created_at,ocr_text,student_text,file_path').eq('student_id', currentUser.id).order('created_at', { ascending: false });
  if (error) { $('historyView').replaceChildren(node('div', 'empty-state', error.message)); return; }
  $('historyView').replaceChildren();
  if (!data.length) { $('historyView').append(node('div', 'empty-state', 'No answers yet. Upload your first answer to get started.')); return; }
  data.forEach(answer => {
    const item = node('button', 'history-item');
    item.type = 'button';
    const body = node('span', 'history-main');
    body.append(node('span', 'history-title', answer.question_context || answer.file_name));
    body.append(node('span', 'history-meta', `${answer.file_name} · ${new Date(answer.created_at).toLocaleDateString()}${answer.edit_flag ? ' · evaluator review' : ''}`));
    const pill = node('span', `status-pill${answer.edit_flag ? ' review' : ''}`, prettyStatus(answer.status));
    item.append(body, pill);
    item.addEventListener('click', () => displayAnswer(answer));
    $('historyView').append(item);
  });
}

async function showReviewQueue() {
  $('workspace').hidden = true;
  $('historyView').hidden = true;
  $('staffView').hidden = false;
  const isAdmin = currentRole === 'admin';
  $('crumbTitle').textContent = isAdmin ? 'All uploads' : 'Evaluator queue';
  const panel = $('staffView');
  panel.replaceChildren(
    node('div', 'card-title', isAdmin ? 'All student uploads' : 'Submissions for review'),
    node('div', 'card-desc', isAdmin ? 'Master access to every student answer and original upload.' : 'Student answers with substantive edits after OCR.'),
  );
  panel.append(node('div', 'empty-state', 'Loading review queue…'));
  if (isAdmin) {
    const { data, error } = await client.from('answers')
      .select('id,file_name,question_context,student_text,ocr_text,file_path,status,created_at')
      .order('created_at', { ascending: false });
    panel.querySelector('.empty-state')?.remove();
    if (error) { panel.append(node('div', 'empty-state', error.message)); return; }
    if (!data.length) { panel.append(node('div', 'empty-state', 'No student uploads yet.')); return; }
    data.forEach(answer => {
      const item = node('article', 'staff-item');
      item.append(node('div', 'card-title', answer.question_context || answer.file_name));
      item.append(node('div', 'history-meta', `${answer.file_name} · ${prettyStatus(answer.status)} · ${new Date(answer.created_at).toLocaleDateString()}`));
      item.append(node('div', 'ocr-excerpt', answer.student_text || answer.ocr_text || 'No extracted text available.'));
      const viewFile = node('a', 'text-button', 'Open original upload');
      viewFile.href = '#';
      viewFile.addEventListener('click', async event => {
        event.preventDefault();
        const { data: signed } = await client.storage.from('answer-files').createSignedUrl(answer.file_path, 300);
        if (signed?.signedUrl) window.open(signed.signedUrl, '_blank', 'noopener');
        else notify('Could not create a private file link.');
      });
      item.append(viewFile);
      panel.append(item);
    });
    return;
  }
  const { data, error } = await client.from('evaluation_reviews')
    .select('id,answer_id,queue_reason,review_status,evaluator_notes,created_at,answers!inner(id,file_name,question_context,student_text,ocr_text,file_path,student_id)')
    .in('review_status', ['pending', 'in_progress']).order('created_at', { ascending: true });
  panel.querySelector('.empty-state')?.remove();
  if (error) { panel.append(node('div', 'empty-state', error.message)); return; }
  if (!data.length) { panel.append(node('div', 'empty-state', 'The review queue is clear.')); return; }
  data.forEach(review => {
    const answer = review.answers;
    const item = node('article', 'staff-item');
    const heading = node('div', 'card-title', answer.question_context || answer.file_name);
    item.append(heading, node('div', 'history-meta', `${answer.file_name} · ${review.queue_reason}`));
    const excerpt = node('div', 'ocr-excerpt', answer.student_text || answer.ocr_text || 'No text available.');
    item.append(excerpt);
    const viewFile = node('a', 'text-button', 'Open original upload');
    viewFile.href = '#';
    viewFile.addEventListener('click', async event => {
      event.preventDefault();
      const { data: signed } = await client.storage.from('answer-files').createSignedUrl(answer.file_path, 300);
      if (signed?.signedUrl) window.open(signed.signedUrl, '_blank', 'noopener');
      else notify('Could not create a private file link.');
    });
    item.append(viewFile);
    const notes = document.createElement('textarea');
    notes.placeholder = 'Evaluator notes for this review…';
    notes.value = review.evaluator_notes || '';
    item.append(notes);
    const done = node('button', 'submit', 'Save notes and complete review');
    done.type = 'button';
    done.addEventListener('click', async () => {
      done.disabled = true;
      const { error: updateError } = await client.from('evaluation_reviews').update({ review_status: 'complete', evaluator_notes: notes.value.trim(), updated_at: new Date().toISOString() }).eq('id', review.id);
      if (!updateError) await client.from('answers').update({ status: 'ready', updated_at: new Date().toISOString() }).eq('id', answer.id);
      done.disabled = false;
      if (updateError) { notify(updateError.message); return; }
      item.remove();
      notify('Review notes saved.');
      if (!panel.querySelector('.staff-item')) panel.append(node('div', 'empty-state', 'The review queue is clear.'));
    });
    item.append(notes, done);
    panel.append(item);
  });
}

function setFile(file) {
  if (!file) return;
  const valid = /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type) || /\.(jpe?g|png|webp|pdf)$/i.test(file.name);
  if (!valid) { notify('Please choose a JPG, PNG, WEBP, or PDF file.'); return; }
  if (file.size > 20 * 1024 * 1024) { notify('That file is over the 20 MB limit.'); return; }
  selectedFile = file;
  const ext = file.name.split('.').pop().toUpperCase();
  $('fileBadge').textContent = ext === 'JPEG' ? 'JPG' : ext;
  $('fileName').textContent = file.name;
  $('fileSize').textContent = file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
  $('fileRow').classList.add('visible');
  $('submitBtn').disabled = false;
}

if (!config.supabaseUrl || !config.supabasePublishableKey) {
  authMessage('Add your Supabase URL and public key to config.js, then reload this page.', true);
  $('signInBtn').disabled = true;
  $('signUpBtn').disabled = true;
} else {
  client = createClient(config.supabaseUrl, config.supabasePublishableKey);
  $('signInBtn').addEventListener('click', async () => {
    authMessage('');
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    if (!email || !password) return authMessage('Enter your email and password.', true);
    const button = $('signInBtn');
    button.disabled = true;
    try {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) authMessage(error.message, true);
    } catch (error) {
      authMessage(error instanceof Error ? error.message : 'Could not reach Supabase. Open this page from the local web address and try again.', true);
    } finally {
      button.disabled = false;
    }
  });
  $('signUpBtn').addEventListener('click', () => {
    $('signupMessage').textContent = '';
    $('signupMessage').style.color = '';
    $('signupForm').reset();
    $('signupDialog').showModal();
    $('signupStudentName').focus();
  });
  $('closeSignupBtn').addEventListener('click', () => $('signupDialog').close());
  $('signupForm').addEventListener('submit', async event => {
    event.preventDefault();
    const studentName = $('signupStudentName').value.trim();
    const email = $('signupEmail').value.trim();
    const password = $('signupPassword').value;
    const button = $('submitSignupBtn');
    const setSignupMessage = (message, isError = false) => {
      $('signupMessage').textContent = message;
      $('signupMessage').style.color = isError ? '#a45d4d' : '#7b8675';
    };
    if (!studentName) return setSignupMessage('Enter the student name.', true);
    if (!email || !password) return setSignupMessage('Enter an email address and password.', true);
    if (password.length < 6) return setSignupMessage('Use a password with at least 6 characters.', true);
    button.disabled = true;
    button.textContent = 'Creating account…';
    try {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: studentName },
        },
      });
      if (error) setSignupMessage(error.message, true);
      else if (data.user?.identities?.length === 0) setSignupMessage('An account with this email already exists. Close this window and sign in instead.', true);
      else if (!data.session) setSignupMessage('Account created, but email confirmation is still enabled. In Supabase, turn off Confirm email under Authentication → Providers → Email, then sign in.', true);
      else {
        $('signupDialog').close();
        authMessage('Account created. You are signed in.');
      }
    } catch (error) {
      setSignupMessage(error instanceof Error ? error.message : 'Could not reach Supabase. Open this page from the local web address and try again.', true);
    } finally {
      button.disabled = false;
      button.textContent = 'Create account';
    }
  });
  client.auth.onAuthStateChange((_event, session) => { setTimeout(() => { void activateUser(session?.user ?? null); }, 0); });
  client.auth.getSession().then(({ data }) => activateUser(data.session?.user ?? null));
}

$('signOutBtn').addEventListener('click', () => client?.auth.signOut());
$('browseBtn').addEventListener('click', () => $('fileInput').click());
$('dropzone').addEventListener('click', event => { if (event.target.id !== 'browseBtn') $('fileInput').click(); });
$('dropzone').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('fileInput').click(); } });
$('fileInput').addEventListener('change', () => setFile($('fileInput').files[0]));
$('removeFile').addEventListener('click', () => { selectedFile = null; $('fileInput').value = ''; $('fileRow').classList.remove('visible'); $('submitBtn').disabled = true; });
['dragenter', 'dragover'].forEach(type => $('dropzone').addEventListener(type, event => { event.preventDefault(); $('dropzone').classList.add('dragover'); }));
['dragleave', 'drop'].forEach(type => $('dropzone').addEventListener(type, event => { event.preventDefault(); $('dropzone').classList.remove('dragover'); }));
$('dropzone').addEventListener('drop', event => setFile(event.dataTransfer.files[0]));
$('question').addEventListener('input', event => { $('wordCount').textContent = `${event.target.value.length} / 500`; });
$('submitBtn').addEventListener('click', uploadAnswer);
$('saveEditBtn').addEventListener('click', saveAnswerEdit);
$('backToUploadBtn').addEventListener('click', showUpload);
$('newAnswerBtn').addEventListener('click', showUpload);
$('myAnswersBtn').addEventListener('click', showHistory);
$('reviewQueueBtn').addEventListener('click', showReviewQueue);

