declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the requestId middleware on every request. */
      requestId?: string;
      /** Set by requireSession once the bearer token is verified and the user is loaded. */
      user?: { id: string; email: string; displayName: string };
    }
  }
}
export {};
