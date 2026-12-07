# Reglas de la Quiniela (v1)

## Juego
- Cada quiniela tiene una lista de partidos (de una o varias ligas).
- Por cada partido el jugador marca **L** (gana local), **E** (empate) o **V** (gana visitante).
- **1 punto por acierto.**
- Cuenta el **resultado a los 90 minutos** (más el tiempo agregado). Prórroga y penales **no** cuentan.

## Partido estelar (desempate)
- El desempate es **opcional** (switch "Desempate con partido estelar" al armar la quiniela). Sin desempate,
  quienes empaten en puntos comparten el lugar. Se puede activar o quitar al editar mientras no haya empezado
  ningún partido de la quiniela.
- Con desempate, la quiniela tiene **un** partido marcado como estelar ⭐.
- Además de su L/E/V, cada jugador pone el **marcador** de ese partido.
- Orden de la tabla:
  1. Más puntos.
  2. Atinó el marcador exacto del estelar.
  3. Menor distancia al marcador real: |goles local pronosticados − reales| + |goles visitante pronosticados − reales|.
  4. Si sigue el empate, comparten el lugar (y el premio se reparte).
- Si el partido estelar se anula, no hay desempate: quienes empaten en puntos comparten el lugar.

## Cierre de pronósticos
- Cada partido se **bloquea al pitazo inicial** (por partido, no por jornada).
- El marcador del estelar se bloquea al inicio del partido estelar.
- Los pronósticos de los demás se **revelan** cuando arranca cada partido.
- Si alguien no llenó un partido antes del cierre, ese partido vale 0 para esa persona.
- Un pick se puede **cambiar** a otra opción antes del pitazo, pero no quitar: tocar otra vez el que ya
  está marcado no hace nada (así nadie lo borra sin querer).
- Cada vez que alguien pone o cambia un pick queda registrado con la hora. Después del pitazo, los admins del
  grupo ven ese **historial de picks** en la pantalla del partido, para resolver reclamos.

## Inscripción
- Se puede entrar a una quiniela **hasta antes del primer pitazo**. Quien llega después entra a partir de la siguiente.
- Al armar cada quiniela, el admin elige quién participa (por default, todos los miembros del grupo).
- Quien no participa en una quiniela puede ver sus partidos y la tabla, pero no el pozo.

## Editar una quiniela
- El admin puede cambiar el nombre, quitar o agregar partidos **que no han empezado** y cambiar el partido estelar
  mientras **ni el estelar actual ni el nuevo** hayan empezado.
- Si cambia el estelar, se borran los marcadores de desempate y todos deben ponerlo de nuevo.
- Los picks de un partido que se quita se borran. Cada cambio queda registrado y se avisa a los participantes.
- Una quiniela terminada no se puede editar.

## Partidos anulados
- Partido **pospuesto, suspendido o cancelado** = **anulado para todos** (nadie suma ese punto).
- Un **pitazo retrasado** (empieza tarde el mismo día) **no** anula: el partido sigue normal y cuenta.
- Si un pospuesto o suspendido se reanuda en las siguientes ~5 horas, el robot lo detecta solo y vuelve a contar;
  mientras tanto la jornada no se cierra. Si se juega después y el admin lo reactiva antes de cerrar la quiniela, vuelve a contar.

## Datos y correcciones
- Los resultados se cargan solos (ESPN; respaldo API-Football).
- Solo el súper admin puede corregir un marcador a mano (afecta a todos los grupos); un partido corregido a mano ya no lo modifica el robot.
- Partidos que terminaron en prórroga sin desglose de 90' se marcan **"por revisar"** para que el súper admin confirme.

## Permisos
- **Súper admin (dueño de la plataforma):** se configura en el servidor. Único que puede corregir marcadores (los partidos son compartidos entre grupos), moderar grupos y **autorizar quién puede crear grupos** (creación cerrada, con código que él entrega).
- **Dueño del grupo:** quien lo crea (con autorización). Arma quinielas, elige el estelar, invita/saca gente, marca pagos, nombra co-admins y puede transferir el grupo.
- **Co-admin:** lo nombra el dueño. Mismos permisos que el dueño excepto quitarle permisos al dueño o borrar el grupo.
- **Participante:** llena picks y ve la tabla.
- Un grupo nunca se queda sin dueño; si el dueño se va sin transferir, pasa al co-admin más antiguo.
- Nadie, ni los admins, ve los picks ajenos antes del pitazo.
- Cada cambio de permisos queda registrado.
- Al entrar se pide el **nombre** del participante (no apodo); así aparece en la tabla.

## Dinero
- La app **no cobra ni guarda dinero**. Solo muestra quién ya pagó (✅ / ⏳), marcado por el admin.
- La **entrada** y el **pozo** (entrada × los que ya pagaron) son solo informativos, según lo que marque el admin.
  El admin decide si el pozo se muestra a todos.
