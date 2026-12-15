import { appReady } from "@/lib/appReady";

export function App() {
  return (
    <main data-ready={appReady}>
      <h1>Tsek Grade</h1>
      <p>Bootstrap environment ready.</p>
    </main>
  );
}
