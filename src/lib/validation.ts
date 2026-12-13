export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (v: string) => EMAIL_RE.test(v.trim());
export const EMAIL_HINT = "Enter a full email address, like name@yourcompany.com.";
