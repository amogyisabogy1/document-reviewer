import "@blueprintjs/core/lib/css/blueprint.css";
import "@blueprintjs/icons/lib/css/blueprint-icons.css";
import { Alignment, type BreadcrumbProps, Breadcrumbs, Button, Colors, FocusStyleManager, Navbar } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { href, parseRoute, type Route } from "./api.ts";
import { Launch } from "./Launch.tsx";
import { ReviewPage } from "./ReviewPage.tsx";
import { ReviewsList } from "./ReviewsList.tsx";
import { SourceViewer } from "./SourceViewer.tsx";
import { TaskHome } from "./TaskHome.tsx";
import { TemplateBuilder } from "./TemplateBuilder.tsx";
import { Templates } from "./Templates.tsx";

FocusStyleManager.onlyShowFocusOnTabs();

function crumbs(r: Route): BreadcrumbProps[] {
  switch (r.name) {
    case "tasks": return [{ text: "Run a review", icon: "play" }];
    case "launch": return [{ text: "Run a review", href: href.tasks(), icon: "play" }, { text: r.templateId }];
    case "reviews": return [{ text: "Reviews", icon: "th" }];
    case "review": return [{ text: "Reviews", href: href.reviews(), icon: "th" }, { text: r.reviewId }];
    case "source": return [{ text: "Reviews", href: href.reviews(), icon: "th" }, { text: r.reviewId, href: href.review(r.reviewId, r.runId) },
      { text: `${r.rowId} · ${r.questionId}` }];
    case "templates": return [{ text: "Templates", icon: "build" }];
    case "template": return [{ text: "Templates", href: href.templates(), icon: "build" }, { text: r.templateId ? "Edit template" : "New template" }];
  }
}

// Grey page, white panels: the Blueprint light-gray background the reference designs use.
document.body.style.background = Colors.LIGHT_GRAY5;

function App() {
  const [route, setRoute] = useState<Route>(parseRoute(location.hash));
  useEffect(() => {
    const on = () => { setRoute(parseRoute(location.hash)); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const nav = (name: Route["name"][], icon: "play" | "th" | "build", text: string, to: string) => (
    <Button minimal icon={icon} text={text} active={name.includes(route.name)} onClick={() => (location.hash = to)} />
  );
  return (
    <>
      <Navbar>
        <Navbar.Group align={Alignment.LEFT}>
          <Navbar.Heading>Document Review</Navbar.Heading>
          <Navbar.Divider />
          {nav(["tasks", "launch"], "play", "Run a review", href.tasks())}
          {nav(["reviews", "review", "source"], "th", "Reviews", href.reviews())}
          {nav(["templates", "template"], "build", "Templates", href.templates())}
        </Navbar.Group>
      </Navbar>
      <div style={{ padding: "24px 24px 48px", maxWidth: 1600, margin: "0 auto" }}>
        {!["tasks", "launch", "review", "source"].includes(route.name) && <div style={{ marginBottom: 12 }}><Breadcrumbs items={crumbs(route)} /></div>}
        {route.name === "tasks" && <TaskHome />}
        {route.name === "launch" && <Launch key={route.templateId} templateId={route.templateId} />}
        {route.name === "reviews" && <ReviewsList />}
        {route.name === "review" && <ReviewPage key={route.reviewId} reviewId={route.reviewId} runId={route.runId} />}
        {route.name === "source" && <SourceViewer key={`${route.rowId}|${route.questionId}`} {...route} />}
        {route.name === "templates" && <Templates />}
        {route.name === "template" && <TemplateBuilder key={(route.templateId ?? "") + (route.copyOf ?? "")} templateId={route.templateId} copyOf={route.copyOf} />}
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
