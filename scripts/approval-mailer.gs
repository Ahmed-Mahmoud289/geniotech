const ADMIN_EMAIL = 'geniotech2232@gmail.com';

function authorizeMailer() {
  GmailApp.getAliases();
}

function doPost(event) {
  try {
    if (!event.postData || event.postData.contents.length > 20000) return output({ ok: false });
    const payload = JSON.parse(event.postData.contents);
    const expected = PropertiesService.getScriptProperties().getProperty('MAILER_SECRET') || '';
    const supplied = String(payload.secret || '');
    if (!expected || !constantTimeEqual(expected, supplied)) return output({ ok: false });
    if (payload.to !== ADMIN_EMAIL || typeof payload.subject !== 'string'
      || typeof payload.text !== 'string' || typeof payload.html !== 'string') {
      return output({ ok: false });
    }

    GmailApp.sendEmail(ADMIN_EMAIL, payload.subject, payload.text, {
      htmlBody: payload.html,
      name: 'Geniotech account approvals',
    });
    return output({ ok: true });
  } catch (error) {
    console.error('Approval mail could not be sent', error);
    return output({ ok: false });
  }
}

function constantTimeEqual(expected, supplied) {
  if (expected.length !== supplied.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return mismatch === 0;
}

function output(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
