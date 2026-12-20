import { getRouteApi } from "@tanstack/react-router";

const authenticatedRoute = getRouteApi("/_authenticated");

/** The signed-in employee; only for components rendered under the protected pages. */
export function useStaff() {
  return authenticatedRoute.useRouteContext().staff;
}
