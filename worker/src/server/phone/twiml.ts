import { CALL_SECONDS } from './line.ts';
import type { PhoneLine } from './line.ts';

function xml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
function twiml(content: string) {
  return new Response('<Response>' + content + '</Response>', {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function voiceResponse(result: ReturnType<PhoneLine['dial']>, env: Env) {
  if (result === 'closed') return twiml('<Reject reason="busy"/>');
  if (result === 'prompt')
    return twiml(
      '<Gather input="dtmf" numDigits="6" timeout="20"><Say>Welcome to Pocket Radio. Enter the six digit PIN.</Say></Gather><Hangup/>',
    );
  if (result === 'invalid')
    return twiml('<Say>That PIN did not match. Please call again.</Say><Hangup/>');
  const uri =
    env.SIP_URI.replace(/^sips:/, 'sip:') + ';destination=' + result.destination + ';transport=tls';
  return twiml(
    '<Dial answerOnBridge="true" timeLimit="' +
      CALL_SECONDS +
      '"><Sip username="' +
      xml(env.SIP_USERNAME) +
      '" password="' +
      xml(env.SIP_PASSWORD) +
      '">' +
      xml(uri) +
      '</Sip></Dial><Hangup/>',
  );
}
