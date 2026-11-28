# ADR-0021 · El equipo es un elenco fijo, con su puesto en una estación o en un riel

- **Fecha:** 2026-11-28 · **Estado:** aceptada el 2026-11-28, a pedido del dueño, que respondió sus
  tres preguntas; Claude eligió los detalles (CLAUDE.md §1b). Ese mismo día el dueño la cambió: de
  dos a cuatro agentes, al azar de la semilla, y no todos sobre una estación (puntos 1 a 3).
- **Tarea:** F6 de `DEVELOPMENT_PLAN.md`, reabierta para rehacer el GIF del README.
- **Enmienda:** ADR-0014 G4 (las figuras de pie sobre los tubos, que nunca cubren una estación, y
  el cambio de equipo de `seriousOnly`), ADR-0018 (una figura es la misma solo en el mismo sitio) y
  ADR-0019, puntos 2 y 3 (las llegadas por las líneas y el único que se va).
- **Depende de:** ADR-0014 G4 y G8, ADR-0016, ADR-0017 (el GIF), ADR-0018 y ADR-0019.

## Contexto

El dueño, el 2026-11-28, mirando el GIF: tiene demasiado movimiento, y lo causa el equipo. Mientras
la trenza recorre y las estaciones se encienden, llegan unas figuras; a mitad de camino se borran las
que había, vuelven, empiezan a aparecer otras, y luego hay otra secuencia más. Pidió que las figuras
que aparecen se queden, se muevan o cambien de pose; que si se van, se vayan por una puerta o
deslizándose, como un relevo fluido y coherente; y que puedan pararse encima de las estaciones, como
agentes de esa estación: de pie, sentadas o agachadas, como sembrando.

El código da las tres causas de lo que se ve:

1. **Una figura es su sitio, no quien es.** `crewFor` rehace el equipo en cada evento. Los sitios se
   buscan en los tubos, lejos de `scene.obstacles`, que crecen cuando cada estación revela sus nodos,
   sus nombres y su telemetría. Una figura empujada a otro sitio cambia de clave (`spotKey`), React la
   desmonta y entra de nuevo, con otra llegada.
2. **A mitad de camino cambia el equipo entero.** Cuando Persona espera, `seriousOnly` deja solo las
   poses serias: todas las de juego se van a la vez y llega otro equipo.
3. **Las llegadas duran más que el circuito.** Cada una espera de 150 a 1350 ms y camina hasta 4,8 s,
   así que cada evento que remonta figuras arranca otra secuencia mientras la anterior sigue.

Las tres preguntas, respondidas por el dueño ese día: cuando la solicitud llega a su estación, el
agente **cambia de pose**; **tres agentes en estaciones distintas**; y al cerrar se van **en relevo,
todos, de a uno**. Luego cambió la segunda: «pueden ser aleatorio la cantidad de agentes, mínimo 2
hasta 4, y que no siempre tengan que estar sobre una estación: a veces algunos o uno sí y los otros
en los rieles aplicando sus poses», como la que se sienta sobre los rieles.

## Decisión

1. **Un elenco fijo por corrida** (`castFor`, `crew.ts`). La semilla de la corrida elige, una sola
   vez, cuántos agentes (de dos a cuatro), cuántos van en una estación (al menos uno, y al menos uno en
   los rieles), cuáles estaciones, cuáles puntos de los tubos y qué poses. La clave de un agente es la
   corrida y su número (`<corrida>-agente-<n>`), no su sitio: mientras la corrida dura, React nunca lo
   desmonta. Cambiar de pose o irse es otra cosa que le pasa al mismo agente. Un sitio sin espacio se
   salta, así que una ventana chica puede tener menos.
2. **Su puesto, en una estación o en un riel.** El agente de una estación se para o se sienta en el
   borde de su burbuja, en un ángulo de la mitad de arriba (cada 15°, de −150° a −30°, el de arriba
   primero) a 35° o más de las conexiones de la estación. Ese ángulo entra en `connectionsOf` de
   `scene.ts` como una conexión más: los nodos de su estación lo evitan desde el primer cuadro, antes
   de existir. El agente de un riel se para en el borde de arriba de un tubo poco inclinado, o se
   sienta en su centro, en 30, 40, 50, 60 o 70 % de su largo. Todo puesto cabe en la ventana y no toca
   el encabezado, el reloj, las herramientas, el muelle, el alto de Filtro, otra estación, los nodos
   que cualquier estación podría abrir (de uno a cinco, `reachOf`), ni lo que se ve de otra línea. Su
   caja, la que envuelve todas sus poses, entra en la reserva de la escena (`Reserved`): la
   telemetría, los nombres y el rótulo de la rama la evitan, y los paneles de la ultraancha también,
   porque queda en `obstacles`. El puesto depende solo de la semilla, de la ventana y de los tubos,
   que no cambian durante la corrida: el agente no se mueve de él.
3. **Sus poses.** El de una estación, hasta que la solicitud llega a ella (su estado deja de ser
   `pending`), una de descanso que elige la semilla: **sentado** en la burbuja, **agachado, sembrando**
   (las dos, nuevas, con los trazos y puntos de B7) o **de pie** (`firme`); desde entonces, la de
   trabajo: la de B7 para esa estación si existe (`escudo` en Filtro, `lupa` en Conocimiento, `llave`
   en CRM, `espera` en Persona), y si no, `portapapeles`. El de un riel toma dos poses de juego
   (`barre`, `se-asoma`, `empuja`, `cafe`, `mide`, `saluda` o `sentado`; `cafe` y `sentado`, sentadas en
   el tubo): una hasta que la solicitud cruza su tubo y la otra después. Si la corrida se detiene,
   falla o espera a la persona (`seriousOnly`), un agente en una pose de juego se pone `firme`: el mismo
   agente, otra pose, nunca otro equipo. Cambiar de pose es un movimiento: las extremidades y las
   articulaciones pasan de una forma a la otra (la propiedad `d` de CSS, 320 ms; toda pose tiene las
   mismas órdenes de trazo), el punto de apoyo se desliza (`transform`, 320 ms) y los objetos nuevos se
   funden.
4. **Llegan una vez, por una puerta.** Solo cuando el elenco se monta, al empezar la corrida: cada
   agente sale de una puerta en su puesto, por turnos (cada 450 ms). Nadie llega caminando por las
   líneas, y nadie llega otra vez a mitad de la corrida.
5. **Se van en relevo.** Cuando la corrida cierra por su ruta (`closedOnRoute`), 500 ms después, uno
   a uno, cada 700 ms: los primeros se meten por su puerta, que se cierra tras ellos; el último se pone
   de pie si estaba sentado, camina a Cierre y se va en tobogán por la última línea, como en ADR-0019.
   El orden del relevo lo mezcla la semilla, así que el último puede ser de una estación o de un riel.
   Una corrida que se detiene, falla o espera a la persona no despide a nadie: el elenco se queda en su
   puesto.
6. **Sigue siendo decoración.** Todo sale, puro, de la vista y de la semilla, y se mueve solo con
   `motion.css`: sin estado ni temporizadores nuevos. Un cambio de pose repite lo que la estación ya
   muestra; nada del estado se lee solo en el equipo. Con «reducir movimiento», el elenco aparece en
   su puesto y su pose final, sin puerta, sin forma que cambia y sin relevo.

## Verificación

- Para cada caso dorado, cada prefijo de sus eventos y las cuatro ventanas de `board:shots`: las
  mismas claves y los mismos puestos en todos los cuadros; ninguna caja de un agente toca un nodo, un
  texto, la telemetría, otra estación ni los marcos de la página. En 40 corridas de cada ventana
  completa: de dos a cuatro agentes, al menos uno en una estación y uno en un riel, con todas las
  cantidades y alguno sentado en un tubo.
- La pose de un agente cambia solo cuando la solicitud llega a su estación o cruza su tubo, o cuando
  empieza `seriousOnly`.
- Nadie se va si la corrida no cerró por su ruta; en el relevo, los tiempos van en orden y solo el
  último se desliza.
- Toda pose tiene las mismas órdenes de trazo en sus extremidades y articulaciones.
- Mutantes, cada uno en rojo en su prueba y restaurado por hash: la clave por sitio (R1), la escena
  que no reserva el puesto entre las conexiones (R2), el cambio de elenco de `seriousOnly` (R3), la
  llegada en cada cambio de pose (R4), el relevo sin orden (R5), irse sin cerrar por la ruta (R6), una
  pose con otras órdenes de trazo (R7) y el elenco sin caja en `obstacles` (R8). R2 y R8 sobrevivieron
  la primera vez: R2 estaba planteado en los dos lados a la vez (el elenco y la escena), y para R8
  faltaba la prueba de que la escena guarda las cajas, que agrega `crew.test.ts`.
- Mirado en los cuadros de `npm run board:gif`, y el GIF regrabado.

## Consecuencias

- Las estaciones con puesto abren sus nodos un poco distinto que antes: cambian las capturas de
  `board:shots` y los cuadros de `docs/recorrido.md`, que se vuelven a tomar.
- El README dice hoy «llegan caminando o por una puerta, y al cerrar uno se va en tobogán»: cambia a
  lo de este documento.
- Lo que ADR-0019 dice de la trenza (punto 1) sigue igual.
- La corrida del GIF (la 1) trae tres agentes: dos en una estación y uno en un riel, de pie. Otras
  corridas sientan a alguien en un tubo; la semilla no se ajustó para que lo haga la del GIF.
