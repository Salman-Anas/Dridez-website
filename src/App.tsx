import { BrowserRouter, Routes, Route } from 'react-router-dom';

import { AuthProvider } from './components/AuthProvider';
import { Dashboard } from './components/Dashboard';
import { Layout } from './components/Layout';
import { Drivers } from './pages/Drivers';
import { Users } from './pages/Users';
import { Rides } from './pages/Rides';
import { Payments } from './pages/Payments';
import { DriverAccounts } from './pages/DriverAccounts';
import { Tickets } from './pages/Tickets';
import { SupportChat } from './pages/SupportChat';
import { RecoverData } from './pages/RecoverData';
import { PrivacyPolicy } from './pages/PrivacyPolicy';
import { Login } from './pages/Login';
import { Tasks } from './pages/Tasks';
import { Fares } from './pages/Fares';
import { Employees } from './pages/Employees';
import { Agents } from './pages/Agents';
import { Referrals } from './pages/Referrals';
import { RequireArea } from './components/RequireArea';

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/privacypolicy" element={<PrivacyPolicy />} />
          <Route path="/recoverData" element={<RecoverData />} />
          <Route path="/recoverdata" element={<RecoverData />} />
          <Route path="/" element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="rides" element={<RequireArea area="rides"><Rides /></RequireArea>} />
            <Route path="drivers" element={<RequireArea area="drivers"><Drivers /></RequireArea>} />
            <Route path="users" element={<RequireArea area="users"><Users /></RequireArea>} />
            <Route path="referrals" element={<RequireArea area="users"><Referrals /></RequireArea>} />
            <Route path="payments" element={<RequireArea area="payments"><Payments /></RequireArea>} />
            <Route path="driver-accounts" element={<RequireArea area="payments"><DriverAccounts /></RequireArea>} />
            <Route path="tickets" element={<RequireArea area="tickets"><Tickets /></RequireArea>} />
            <Route path="support-chat" element={<RequireArea area="chats"><SupportChat /></RequireArea>} />
            <Route path="tasks" element={<RequireArea adminOnly><Tasks /></RequireArea>} />
            <Route path="fares" element={<RequireArea area="fares"><Fares /></RequireArea>} />
            <Route path="employees" element={<RequireArea adminOnly><Employees /></RequireArea>} />
            <Route path="agents" element={<RequireArea adminOnly><Agents /></RequireArea>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
