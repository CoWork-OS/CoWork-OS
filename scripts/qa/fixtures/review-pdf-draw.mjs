// The smoke harness uses the real React viewer with manually settled PDF.js draws.
// A closed canvas deliberately finishes late to exercise the stale-callback guard.
export const GlobalWorkerOptions = {};
const draws = [];
window.addEventListener("keydown", (event) => {
  if (event.key !== "F6" && event.key !== "F7") return;
  const draw = draws.shift();
  if (!draw) return;
  if (event.key === "F7") draw.reject(new Error("Fixture PDF drawing failed"));
  else draw.resolve();
});

export function getDocument() {
  return {
    destroy: async () => {},
    promise: Promise.resolve({
      numPages: location.pathname === "/pdf-large" ? 30 : 2,
      getPage: async (pageNumber) => ({
        getViewport: () => ({ width: 120, height: 80 }),
        getTextContent: async () => ({ items: [] }),
        render({ canvas, canvasContext }) {
          const draw = Promise.withResolvers();
          draws.push(draw);
          canvas.dataset.drawing = "waiting";
          return {
            cancel() {},
            promise: draw.promise.then(() => {
              canvasContext.fillText("Page " + pageNumber, 10, 20);
              canvas.dataset.drawing = "done";
            }),
          };
        },
      }),
    }),
  };
}
