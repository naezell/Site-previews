export function phone(value) {
  const digits = value.trim().replace(/[ ().+-]/g,'');
  return /^1?\d{10}$/.test(digits) ? '+1'+digits.slice(-10) : '';
}
export const email = value => /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(value.trim()) ? value.trim() : '';

export const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'}).format(Date.now());
export function after(days) {
  const date = new Date(today());
  date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
}

// Dictation is only a suggestion. Never overwrite a typed value or guess among alternatives.
export function suggest(text) {
  const normalized = text.replace(/\s+at (?:sign )?/gi,'@').replace(/\s+dot\s+/gi,'.');
  const emails = [...new Set(normalized.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)||[])];
  const numbers = [...new Set((text.match(/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g)||[]).map(phone))];
  const contact = text.match(/(?:name is|contact is|spoke (?:with|to))\s+([a-z'-]+(?: [a-z'-]+){0,2})(?=[,.!?]|$)/i);
  return {contact:contact?.[1]||'',direct:numbers.length===1?numbers[0]:'',email:emails.length===1?emails[0]:''};
}
export const results = {
  interested:'Interested', callback:'Call back', called:'Spoke with owner', missed:'No answer',
  voicemail:'Left voicemail', declined:'Not interested', opted_out:'Do not contact', wrong:'Wrong number'
};
export const closed = key => ['declined','opted_out','wrong'].includes(key);
