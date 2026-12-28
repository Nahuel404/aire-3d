export const DOC = c => `<button data-x>CERRAR</button>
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
<tr><td>Malla<td>Rectilínea graduada, con planos apoyados en tus cotas. Los dos espacios de 20 mm usan la mitad del tamaño nominal en altura y son volúmenes separados por la chapa.</table>
<h2>Qué está confirmado</h2><p>350 × 275 × 304 mm, segunda cámara para el radiador de 240 y posiciones de ventiladores: ficha de Solarmax. GPU de 236 × 126 × 50 mm y 250 W: MSI. Fuente de 150 × 150 × 86 mm: ASUS. Los dos espacios de 20 mm: tu medición. El máximo de GPU de 340 mm sólo entra a lo largo de los 350, y eso confirma que ese es el eje de profundidad.</p>
<p>Radiador acostado, arriba en la segunda cámara, con el largo a lo largo de la profundidad: medido sobre tu foto, ±10 mm.</p><h2>Qué está estimado</h2><table><tr><th>Dato<th>Efecto si está mal<th>Cómo mejorarlo</tr>
<tr><td>Curvas P-Q y rpm de todos los ventiladores<td>Es la mayor incertidumbre: ±20 a 30 % en caudales<td>Cargar la curva del fabricante; leer rpm reales en BIOS o HWiNFO
<tr><td>Área abierta de frente, piso, techo y lateral<td>±10 a 25 % en el reparto pasivo<td>Contar agujeros en 5 × 5 cm y medir su diámetro
<tr><td>Bandeja a 98 mm del lateral y ancho de la ventana al radiador<td>Cambia cuánto alimenta al AIO el compartimento principal<td>Medir con regla
<tr><td>Interior de la GPU: aletas, zona de paso, laterales abiertos<td>±25 % en su caudal y en la recirculación<td>Medir temperatura de entrada con una sonda bajo la placa
<tr><td>UA del disipador de la GPU<td>±6 °C en el chip. Ajustado para dar cerca de 70 °C a 250 W en banco abierto, valor publicado para esta Ventus 2X (NoobFeed, enero de 2026)<td>Comparar con HWiNFO y ajustar UA
<tr><td>UA del radiador y R de la CPU<td>±4 °C refrigerante, ±8 °C CPU<td>Ídem
<tr><td>Orientación de la fuente<td>Se supone que aspira por el lateral perforado y expulsa atrás<td>Mirar hacia dónde apunta su ventilador</table>
<h2>Qué queda afuera</h2><ul><li>Giro del chorro de los ventiladores, ruido, y aspas o motor en detalle.<li>Radiación entre componentes. Conducción de la GPU a la placa madre.<li>Todo lo menor que una celda. RAM, mangueras y cables se representan como pantallas o arrastre equivalente.<li>Con ${c.h} mm de celda, los chorros están suavizados. Mirá el estudio de malla antes de creer diferencias menores que su dispersión.</ul>
<h2>Tiempo térmico</h2><p>El aire corre en tiempo real físico. Un disipador tarda minutos en calentarse, así que por defecto su capacidad se divide por ${c.accel} (los nodos secundarios, algo más). El régimen final es el mismo; el transitorio que ves, no. Con factor 1 el calentamiento es real.</p>
<h2>Cómo leerlo</h2><p>Sirve para comparar configuraciones entre sí con los mismos supuestos. Los valores absolutos no están calibrados con mediciones de tu equipo. Mientras el estado diga TRANSITORIO los números todavía se mueven.</p>`
