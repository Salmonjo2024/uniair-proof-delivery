import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Uniair POD" },
      { name: "description", content: "Pilot unggah Proof of Delivery" },
      { property: "og:title", content: "Uniair POD" },
      { property: "og:description", content: "Pilot unggah Proof of Delivery" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="bg-navy px-6 py-4 text-navy-foreground">
        <span className="text-lg font-semibold">Uniair POD</span>
      </header>
      <main className="flex flex-1 items-center justify-center px-4">
        <div className="text-center">
          <h1 className="text-4xl font-bold text-foreground">Uniair POD</h1>
          <p className="mt-3 text-lg text-muted-foreground">Pilot unggah Proof of Delivery</p>
          <button
            type="button"
            className="mt-8 rounded-md bg-primary px-6 py-3 font-medium text-primary-foreground hover:bg-primary/90"
          >
            Mulai
          </button>
        </div>
      </main>
    </div>
  );
}
