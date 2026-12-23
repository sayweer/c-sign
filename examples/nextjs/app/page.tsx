import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { DOMAIN } from "@/lib/c-sign";
import { SESSION_COOKIE, sessionAccount } from "@/lib/session";

async function signOut() {
  "use server";
  (await cookies()).delete(SESSION_COOKIE);
  revalidatePath("/");
}

export default async function Home() {
  const account = sessionAccount((await cookies()).get(SESSION_COOKIE)?.value);

  return (
    <main>
      <h1>C-Sign + Next.js</h1>
      {account ? (
        <>
          <p>
            Signed in as <code style={{ wordBreak: "break-all" }}>{account}</code>
          </p>
          <form action={signOut}>
            <button type="submit">Sign out</button>
          </form>
        </>
      ) : (
        <>
          <p>Not signed in.</p>
          <p>
            A wallet signs the message from <code>GET /api/challenge</code> for <code>{DOMAIN}</code> and sends the signature to{" "}
            <code>POST /api/verify</code>. A valid sign-in sets an HttpOnly session cookie. See the README to sign in from the terminal.
          </p>
        </>
      )}
    </main>
  );
}
