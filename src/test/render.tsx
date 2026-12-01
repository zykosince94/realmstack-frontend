import { StrictMode } from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "../app/App";

/** Renders the dashboard with a fresh query cache that never retries, so failures show at once. */
export function renderApp(options: { strict?: boolean } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const app = <QueryClientProvider client={queryClient}><App /></QueryClientProvider>;
  return render(options.strict ? <StrictMode>{app}</StrictMode> : app);
}
