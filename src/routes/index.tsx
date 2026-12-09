import { createFileRoute, redirect } from "@tanstack/react-router";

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
  beforeLoad: () => {
    throw redirect({ to: "/resi" });
  },
});
