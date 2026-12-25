import {cleanRemoteName} from '../../../shared/remote-control.js';

// The email with a join code. It looks like supabase/templates/confirmation.html and has no link in it:
// the mail provider can read this, and the link's secret must stay between the person and the station.
const escaped=(text:string)=>text.replace(/[&<>"']/g,character=>`&#${character.charCodeAt(0)};`);

/** A church types its own name, and anyone can open a workspace. A name with a web address, an email address
 * or a phone number in it could make this email somebody's bait, so then it isn't shown. */
export function churchInEmail(name:unknown){
  const shown=cleanRemoteName(name,80);
  // Fullwidth and circled characters count as the plain ones they look like.
  const plain=shown.normalize('NFKC');
  const bait=/@|\/\/|\b(?:https?|www)\b/i.test(plain)
    // "Life.Church" and "1.2.3", but not "St. Mary’s", "R.C.C.G. Hope" or "Church 2.0".
    ||/[.。]\p{L}{2}|\p{N}[.。]\p{N}+[.。]\p{N}/u.test(plain)
    // A year is fine. Five digits together can already be a number to text.
    ||/\p{N}(?:[^\p{L}\p{N}]*\p{N}){4}/u.test(plain);
  return !shown||bait?'a church using Lumen':shown;
}

export function joinCodeEmail(code:string,church:unknown){
  const name=churchInEmail(church),font="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  return {
    subject:'Your code for Lumen remote control',
    text:`Here’s your code: ${code}

Enter it on the phone that opened the remote control link for ${name}.

The code works once and expires in 10 minutes. Never share it.

Didn’t open a remote control link? You can safely ignore this email.

Lumen · Make room for the message.
`,
    html:`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>Your code for Lumen remote control</title>
<style>
  :root { color-scheme: dark; supported-color-schemes: dark; }
  body { margin: 0; padding: 0; background: #0c0d0f; }
  @media (max-width: 600px) {
    .pad { padding-left: 24px !important; padding-right: 24px !important; }
    .title { font-size: 26px !important; }
    .code { font-size: 30px !important; letter-spacing: 6px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#0c0d0f;" bgcolor="#0c0d0f">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#0c0d0f;mso-hide:all;">Your Lumen code is ${code}. It expires in 10 minutes.${'&#8199;&#847;'.repeat(8)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0c0d0f" style="background:#0c0d0f;">
  <tr>
    <td align="center" style="padding:40px 16px 48px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
        <tr>
          <td style="padding:0 4px 24px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="vertical-align:middle;"><img src="https://lumenlive.app/images/email/lumen-icon-96.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;"></td>
                <td style="vertical-align:middle;padding-left:12px;${font}font-size:24px;line-height:24px;font-weight:700;letter-spacing:-0.6px;color:#f5f5f7;">lumen</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td bgcolor="#18191c" style="background:#18191c;border:1px solid #2a2b30;border-radius:24px;">
            <img src="https://lumenlive.app/images/email/lumen-email-glass.jpg" width="560" alt="" style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:23px 23px 0 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td class="pad" style="padding:36px 40px 40px;${font}">
                  <p style="margin:0 0 14px;font-size:12px;line-height:16px;font-weight:700;letter-spacing:2px;color:#dfff75;">REMOTE CONTROL</p>
                  <h1 class="title" style="margin:0 0 14px;font-size:30px;line-height:1.2;font-weight:700;letter-spacing:-0.6px;color:#f5f5f7;">Here’s your code.</h1>
                  <p style="margin:0 0 28px;font-size:16px;line-height:1.65;color:#c4c5cb;overflow-wrap:anywhere;word-break:break-word;">Enter it on the phone that opened the remote control link for <span dir="auto" style="color:#f5f5f7;">${escaped(name)}</span>.</p>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td align="center" bgcolor="#101113" style="background:#101113;border:1px solid #47521f;border-radius:16px;padding:22px 12px;">
                        <span class="code" style="font-family:'SF Mono',SFMono-Regular,Menlo,Consolas,'Roboto Mono',monospace;font-size:36px;line-height:40px;font-weight:600;letter-spacing:10px;color:#dfff75;">${code}</span>
                      </td>
                    </tr>
                  </table>
                  <p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#a8a9b0;">The code works once and expires in 10 minutes. Never share it.</p>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:28px 0 0;"><div style="height:1px;line-height:1px;font-size:1px;background:#2a2b30;">&nbsp;</div></td></tr></table>
                  <p style="margin:22px 0 0;font-size:14px;line-height:1.6;color:#8b8c93;">Didn’t open a remote control link? You can safely ignore this email.</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:28px 12px 0;${font}font-size:12px;line-height:1.7;color:#6f7077;">Lumen · Make room for the message.</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
`,
  };
}
