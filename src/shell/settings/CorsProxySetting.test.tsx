import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CorsProxySetting } from "./CorsProxySetting";

vi.mock("@/host/web/feed", () => ({
  isSecureProxy: (p: string) =>
    p.startsWith("https://") || p.startsWith("http://localhost"),
}));

describe("CorsProxySetting", () => {
  beforeEach(() => localStorage.clear());

  it("loads and saves the proxy; says it is in use", async () => {
    localStorage.setItem("cors_proxy", JSON.stringify("https://old.com/"));
    render(<CorsProxySetting />);
    const input = screen.getByLabelText("CORS Proxy");
    await waitFor(() =>
      expect((input as HTMLInputElement).value).toBe("https://old.com/"),
    );
    expect(screen.getByTestId("cors-proxy-status").textContent).toBe(
      "In use: your proxy, for feeds and AI.",
    );
    await userEvent.clear(input);
    await userEvent.type(input, "https://p.com/?url={{url}{enter}");
    expect(JSON.parse(localStorage.getItem("cors_proxy") ?? '""')).toBe(
      "https://p.com/?url={url}",
    );
    await userEvent.clear(input);
    await userEvent.type(input, "{enter}");
    expect(screen.getByTestId("cors-proxy-status").textContent).toMatch(
      /No proxy/,
    );
  });

  it("empty: no proxy, the app has none of its own", async () => {
    render(<CorsProxySetting />);
    expect(screen.getByTestId("cors-proxy-status").textContent).toBe(
      "No proxy: feeds and AI connect directly only.",
    );
  });

  it("warns of an http:// proxy off localhost", async () => {
    localStorage.setItem(
      "cors_proxy",
      JSON.stringify("http://192.168.1.5:8787/?url={url}"),
    );
    render(<CorsProxySetting />);
    await waitFor(() =>
      expect(screen.getByTestId("cors-proxy-insecure").textContent).toMatch(
        /unencrypted/,
      ),
    );
    await userEvent.clear(screen.getByLabelText("CORS Proxy"));
    await userEvent.type(
      screen.getByLabelText("CORS Proxy"),
      "http://localhost:8787/{enter}",
    );
    expect(screen.queryByTestId("cors-proxy-insecure")).toBeNull();
  });
});
