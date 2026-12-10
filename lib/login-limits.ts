export const LOGIN_MAX_FAILURES = 5;
export const ADDRESS_MAX_FAILURES = 20;
export const ACCOUNT_MAX_FAILURES = 50;

export function tooManyFailures(failures: { here: number; address: number; account: number }) {
  return (
    failures.here >= LOGIN_MAX_FAILURES ||
    failures.address >= ADDRESS_MAX_FAILURES ||
    failures.account >= ACCOUNT_MAX_FAILURES
  );
}
