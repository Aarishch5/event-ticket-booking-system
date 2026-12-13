import { Route, Routes } from "react-router";

import { Auth } from "./components/Auth";
import { Guard } from "./components/Guard";
import { Layout } from "./components/Layout";
import { Home } from "./pages/Home";
import { Events } from "./pages/Events";
import { Bookings } from "./pages/Bookings";
import { Login } from "./pages/Login";
import { Page } from "./pages/Page";

export function App() {
  return (
    <Auth>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="login" element={<Login key="login" />} />
          <Route path="register" element={<Login key="register" register />} />

          <Route element={<Guard />}>
            <Route path="events" element={<Events key="events" />} />
            <Route path="bookings" element={<Bookings />} />
          </Route>

          <Route element={<Guard admin />}>
            <Route path="admin" element={<Events key="admin" admin />} />
          </Route>

          <Route
            path="*"
            element={
              <Page
                title="Page not found"
                description="Check the URL or return home."
              />
            }
          />
        </Route>
      </Routes>
    </Auth>
  );
}
