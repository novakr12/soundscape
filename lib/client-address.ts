import { headers } from "next/headers";

const MOST_ADDRESS = 64;

export function addressFrom(values: Headers) {
  const forwarded = values
    .get("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  return (forwarded || values.get("x-real-ip")?.trim() || "unknown").slice(0, MOST_ADDRESS);
}

export async function clientAddress() {
  return addressFrom(await headers());
}
