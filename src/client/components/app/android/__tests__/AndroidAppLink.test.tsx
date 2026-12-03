import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AndroidAppLink } from "client/components/app/android/AndroidAppLink";
import { PlatformProvider } from "client/hooks/usePlatform";

const ui = {
  get link() {
    return screen.queryByRole("link", { name: "Get the Android app" });
  },
};

const renderLink = ({ userAgent }: { userAgent: string }) =>
  render(
    <PlatformProvider userAgent={userAgent}>
      <AndroidAppLink />
    </PlatformProvider>,
  );

describe("AndroidAppLink", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("links to the Play Store in an Android browser", () => {
    renderLink({ userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/130" });

    const link = ui.link;
    expect(link).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=tech.krebs.lire",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders nothing on desktop", () => {
    const { container } = renderLink({ userAgent: "Mozilla/5.0 (Macintosh) Safari/605" });

    expect(ui.link).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});
