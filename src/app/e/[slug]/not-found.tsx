import Link from "next/link";

export default function EventNotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-semibold">This event isn&apos;t available</h1>
      <p className="mt-2 max-w-md text-muted-foreground">
        It may have been unpublished or removed. Check with your host.
      </p>
      <Link href="/" className="mt-6 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
        Go to the home page
      </Link>
    </main>
  );
}
