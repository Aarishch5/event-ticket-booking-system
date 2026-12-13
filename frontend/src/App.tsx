import { Route, Routes } from 'react-router';

import { Layout } from './components/Layout';
import { Home } from './pages/Home';
import { Page } from './pages/Page';

const pages = [
  ['login', 'Log in'],
  ['register', 'Create an account'],
  ['events', 'Upcoming events'],
  ['bookings', 'My bookings'],
  ['admin', 'Manage events'],
];

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />

        {pages.map(([path, title]) => (
          <Route key={path} path={path} element={<Page title={title} />} />
        ))}

        <Route path="*" element={<Page title="Page not found" description="Check the URL or return home." />} />
      </Route>
    </Routes>
  );
}
