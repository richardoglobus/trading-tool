export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

export const startGoogleLogin = () => {
  window.location.assign("/api/auth/google");
};
