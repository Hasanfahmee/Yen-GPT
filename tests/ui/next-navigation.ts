export function usePathname() {
  return window.location.pathname;
}

export function notFound(): never {
  throw new Error("Unexpected notFound in isolated fixture");
}
export function redirect(href: string): never {
  throw new Error(`Unexpected redirect in isolated fixture: ${href}`);
}

export function useRouter() {
  return {
    push: (href: string) => {
      (window as Window & { __pushed?: string[] }).__pushed ??= [];
      (window as Window & { __pushed: string[] }).__pushed.push(href);
    },
    refresh: () => {},
  };
}
