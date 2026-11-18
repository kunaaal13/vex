export default {
  fetch(): Response {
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
