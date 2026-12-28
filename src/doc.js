const e = t => String(t).replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]))
const piezas = (c, cat) => [['Gabinete', 'gabinetes', c.eq.gabinete], ['Placa', 'placas', c.eq.placa], ['CPU', 'cpus', c.eq.cpu], ['GPU', 'gpus', c.eq.gpu], ['Refrigeración', 'refrigeracion', c.eq.refrigeracion.modelo], ['Fuente', 'fuentes', c.eq.fuente]].map(([t, k, id]) => { const o = cat[k][id]; return o ? `<tr><td>${t}: ${e(o.nombre)}<td>${e(o.estado)}<td>${e(o.notas ?? '')} ${o.fuentes.map((u, i) => `<a href="${e(u)}" target="_blank" rel="noopener" style="color:inherit">fuente ${i + 1}</a>`).join(' ')}</tr>` : '' }).join('')
export const DOC = (c, cat) => `<button data-x>CERRAR</button>
<h2>Qué resuelve</h2><p>Navier-Stokes incompresible 3D no estacionario por volúmenes finitos en grilla MAC, con proyección de presión. No hay trayectorias guionadas: partículas y líneas se integran con RK4 sobre el campo calculado.</p>
<table><tr><th>Pieza<th>Implementación</tr>
<tr><td>Advección<td>Lax-Wendroff con limitador TVD (MC) en velocidad, temperatura y trazadores. Euler explícito, paso variable: Σ|u|Δt/Δx + difusión ≤ ${c.cfl}.
<tr><td>Presión<td>Gradiente conjugado precondicionado con multimalla (V-cycle simétrico, Gauss-Seidel rojo-negro). Iteraciones adaptadas al error de masa.
<tr><td>Turbulencia<td>LES implícita en la malla más subgrilla de Vreman (c = 0,05). Pared: ley potencial de Werner-Wengle.
<tr><td>Ventiladores<td>Disco actuador: el salto de presión sale de la curva P-Q estática más la presión dinámica del caudal real. Afinidad Q ∝ rpm, ΔP ∝ rpm². Un factor K = 2,2 sobre la presión dinámica incluye la pérdida de embocadura; se calibró para que en descarga libre entregue Qmáx. Sin componente de giro.
<tr><td>Chapas, mallas, filtros<td>ΔP = a·v + b·v|v|, implícito dentro del operador de presión. <i>a</i> de Hagen-Poiseuille en los agujeros, <i>b</i> de Idelchik según el área abierta.
<tr><td>Radiador y aletas<td>Medio poroso anisótropo: el radiador sólo deja pasar aire en su eje; las aletas de la GPU lo guían a lo ancho.
<tr><td>Energía<td>Transporte con difusión turbulenta (Pr<sub>t</sub> = 0,85), Boussinesq, conducción por chapa y vidrio (U ≈ 4 W/m²K, con radiación incluida de forma aproximada).
<tr><td>Componentes<td>Nodos con capacidad y resistencia térmica. CPU → refrigerante → radiador → aire, sin contar dos veces el mismo watt.
<tr><td>Exterior<td>${c.ext} mm de aire alrededor; la presión de 0 Pa se fija en ese borde, no en las perforaciones. El escritorio es sólido.
<tr><td>Malla<td>Rectilínea graduada, con planos apoyados en tus cotas. El espacio bajo el gabinete y el que alimenta a la GPU usan media celda en altura.</table>
<h2>De dónde sale cada pieza de este equipo</h2><table><tr><th>Pieza<th>Datos<th>Notas</tr>${piezas(c, cat)}</table><p>"estimado" significa que algún dato importante es una suposición, aunque otros salgan de la ficha.</p>
<h2>Qué está estimado</h2><table><tr><th>Dato<th>Efecto si está mal<th>Cómo mejorarlo</tr>
<tr><td>Curvas P-Q y rpm de todos los ventiladores<td>Es la mayor incertidumbre: ±20 a 30 % en caudales<td>Cargar la curva del fabricante; leer rpm reales en BIOS o HWiNFO
<tr><td>Área abierta de frente, piso, techo y lateral<td>±10 a 25 % en el reparto pasivo<td>Contar agujeros en 5 × 5 cm y medir su diámetro
<tr><td>Posición de chapas interiores y huecos<td>Cambia cómo se comunican las cámaras y cuánto aire recibe el radiador<td>Medir con regla y corregir el JSON del gabinete
<tr><td>Interior de la GPU: aletas, zona de paso, laterales abiertos<td>±25 % en su caudal y en la recirculación<td>Medir temperatura de entrada con una sonda bajo la placa
<tr><td>UA del disipador de la GPU<td>±6 °C en el chip. Sale del JSON de la GPU<td>Comparar con HWiNFO y ajustar UA
<tr><td>UA del radiador y R de la CPU<td>±4 °C refrigerante, ±8 °C CPU<td>Ídem
<tr><td>Orientación de la fuente<td>Cambia por dónde respira<td>Mirar hacia dónde apunta su ventilador</table>
<h2>Qué queda afuera</h2><ul><li>Giro del chorro de los ventiladores, ruido, y aspas o motor en detalle.<li>Radiación entre componentes. Conducción de la GPU a la placa madre.<li>Todo lo menor que una celda. RAM, mangueras y cables se representan como pantallas o arrastre equivalente.<li>Con ${c.h} mm de celda, los chorros están suavizados. Mirá el estudio de malla antes de creer diferencias menores que su dispersión.</ul>
<h2>Tiempo térmico</h2><p>El aire corre en tiempo real físico. Un disipador tarda minutos en calentarse, así que por defecto su capacidad se divide por ${c.accel} (los nodos secundarios, algo más). El régimen final es el mismo; el transitorio que ves, no. Con factor 1 el calentamiento es real.</p>
<h2>Cómo leerlo</h2><p>Sirve para comparar configuraciones entre sí con los mismos supuestos. Los valores absolutos no están calibrados con mediciones de tu equipo. Mientras el estado diga TRANSITORIO los números todavía se mueven.</p>`
