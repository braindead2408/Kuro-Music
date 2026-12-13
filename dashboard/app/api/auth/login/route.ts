import { NextResponse } from "next/server";
import {
  createSessionCookieValue,
  hasAuthSecretConfigured,
  SESSION_COOKIE_NAME,
  verifySecretToken,
} from "@/lib/auth";

export async function POST(request: Request) {
  if (!hasAuthSecretConfigured()) {
    return NextResponse.json(
      { error: "UPDATE_SECRET or DASHBOARD_SECRET is not configured on this Worker." },
      { status: 500 }
    );
  }

  let body: { token?: unknown };
  try {
    body = (await request.json()) as { token?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const provided = typeof body?.token === "string" ? body.token : "";
  const ok = await verifySecretToken(provided);
  if (!ok) {
    return NextResponse.json({ error: "Invalid admin access token" }, { status: 401 });
  }

  const cookieVal = await createSessionCookieValue();
  if (!cookieVal) {
    return NextResponse.json({ error: "Could not issue session" }, { status: 500 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, cookieVal, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 86400,
  });
  return res;
}
