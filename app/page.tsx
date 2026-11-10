import { redirect } from 'next/navigation';

// proxy.ts sends signed-out visitors from /dashboard to /login, so this one redirect covers both cases.
export default function Home() {
  redirect('/dashboard');
}
