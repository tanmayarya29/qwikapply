/** Official recruiters' addresses, for showing the button. The server checks again with its own list (gov-jobs/official-sites.ts). */
const OFFICIAL = /(^|\.)(gov\.in|nic\.in|mil\.in|ibps\.in|rbi\.org\.in|sbi\.co\.in|(sbi|ippbonline|bankofmaharashtra)\.bank\.in|bhel\.in|bhel\.com|barcocesexam\.in|rrc-wr\.com|rrcmas\.in|rrcjaipur\.in|rcfltd\.com|powergrid\.in|cdac\.in|ntpc\.co\.in)$/;

export function isOfficialPage(href: string | undefined): boolean {
  try {
    const u = new URL(href ?? '');
    return u.protocol === 'https:' && OFFICIAL.test(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
