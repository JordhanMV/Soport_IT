import { Navigate, Route, Routes } from 'react-router-dom'
import { Shell } from '../components/Shell'
import { Panel } from './routes/Panel'
import { Personas } from './routes/Personas'
import { Equipos } from './routes/Equipos'
import { Componentes } from './routes/Componentes'
import { Garantias } from './routes/Garantias'
import { Mantenimientos } from './routes/Mantenimientos'
import { Areas } from './routes/Areas'
import { Passwords } from './routes/Passwords'
import { Notas } from './routes/Notas'

export default function App() {
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Panel />} />
        <Route path="/personas" element={<Personas />} />
        <Route path="/equipos" element={<Equipos />} />
        <Route path="/componentes" element={<Componentes />} />
        <Route path="/garantias" element={<Garantias />} />
        <Route path="/mantenimientos" element={<Mantenimientos />} />
        <Route path="/areas" element={<Areas />} />
        <Route path="/contrasenas" element={<Passwords />} />
        <Route path="/notas" element={<Notas />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  )
}
