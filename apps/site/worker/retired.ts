export default {
  fetch(request): Response {
    const url = new URL(request.url)

    if (
      url.hostname === "app.tryvex.cc" &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      return new Response(null, {
        status: 302,
        headers: { location: "https://tryvex.cc/", "cache-control": "no-store" },
      })
    }

    return new Response("This service is no longer available.", {
      status: 410,
      headers: {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    })
  },
} satisfies ExportedHandler
