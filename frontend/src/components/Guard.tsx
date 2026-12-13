import { Navigate, Outlet, useLocation } from "react-router";

import { useAuth } from "./Auth";
import { Page } from "../pages/Page";

export function Guard({ admin = false }: { admin?: boolean }) {
  const { user } = useAuth();
  const location = useLocation();

  if (!user)
    return (
      <Navigate
        to="/login"
        state={{ from: location.pathname + location.search }}
        replace
      />
    );

  if (admin && user.role !== "admin") {
    return (
      <Page title="Access denied" description="This page is for admins only." />
    );
  }

  return <Outlet />;
}
