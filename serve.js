import page from "./web/index.html";

Bun.serve({
  port: 8000,
  hostname: "0.0.0.0",
  development: true,
  routes: {
    "/": page,
    "/model/:file": ({ params }) => new Response(Bun.file(`model/${params.file}`)),
    "/:file": ({ params }) => new Response(Bun.file(`web/public/${params.file}`)),
  },
});

console.log("http://localhost:8000");
