/** The app's look under the names the MCP Apps standard gives pages (`hostContext.styles`). */
const FROM_APP: Record<string, string> = {
  "--color-background-primary": "--color-bg-primary",
  "--color-background-secondary": "--color-bg-secondary",
  "--color-background-tertiary": "--color-bg-tertiary",
  "--color-background-ghost": "--color-bg-hover",
  "--color-background-info": "--color-accent-subtle",
  "--color-background-danger": "--color-error-subtle",
  "--color-background-success": "--color-success-subtle",
  "--color-text-primary": "--color-text-primary",
  "--color-text-secondary": "--color-text-secondary",
  "--color-text-tertiary": "--color-text-muted",
  "--color-text-info": "--color-accent",
  "--color-text-danger": "--color-error",
  "--color-text-success": "--color-success",
  "--color-text-warning": "--color-warning",
  "--color-border-primary": "--color-border",
  "--color-border-secondary": "--color-border-subtle",
  "--color-border-info": "--color-accent",
  "--color-border-danger": "--color-error",
  "--color-border-success": "--color-success",
  "--color-border-warning": "--color-warning",
  "--color-ring-primary": "--color-accent",
  "--color-ring-danger": "--color-error",
  "--font-sans": "--font-ui",
  "--font-mono": "--font-mono",
  "--border-radius-sm": "--radius-sm",
  "--border-radius-md": "--radius-md",
  "--border-radius-lg": "--radius-lg",
  "--border-radius-xl": "--radius-xl",
  "--shadow-sm": "--shadow-sm",
  "--shadow-md": "--shadow-md",
  "--shadow-lg": "--shadow-lg",
};

const FIXED: Record<string, string> = {
  "--font-weight-normal": "400",
  "--font-weight-medium": "500",
  "--font-weight-semibold": "600",
  "--font-weight-bold": "700",
  "--font-text-xs-size": "11px",
  "--font-text-sm-size": "12px",
  "--font-text-md-size": "14px",
  "--font-text-lg-size": "16px",
  "--border-width-regular": "1px",
  "--border-radius-full": "9999px",
};

export function connectorScreenTheme(): "light" | "dark" {
  return document.documentElement.classList.contains("theme-light") ? "light" : "dark";
}

export function connectorScreenStyles(): { theme: "light" | "dark"; styles: object } {
  const app = getComputedStyle(document.documentElement);
  const variables: Record<string, string> = { ...FIXED };
  for (const [name, source] of Object.entries(FROM_APP)) {
    const value = app.getPropertyValue(source).trim();
    if (value) variables[name] = value;
  }
  return { theme: connectorScreenTheme(), styles: { variables } };
}
