import { lazy, Suspense, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  IconDatabase,
  IconChevronLeft,
  IconBrandGithub,
  IconShieldLock,
  IconSparkles,
  IconCode,
  IconHeart,
} from '@tabler/icons-react'
import { Card } from '@/components/ui/Card'
import { modoBarra } from '@/lib/barraEstado'
import { isIOS } from '@/lib/platform'

const VERSION = __APP_VERSION__

const STACK: { label: string; role: string }[] = [
  { label: 'React 19 + TypeScript', role: 'UI' },
  { label: 'Tailwind CSS v4', role: 'Estilos' },
  { label: 'Supabase', role: 'Backend / Auth' },
  { label: 'Vite + PWA', role: 'Build' },
  { label: 'Zustand', role: 'Estado UI' },
  { label: 'Recharts', role: 'Gráficas' },
  { label: 'date-fns', role: 'Fechas' },
]

const BARRA = {
  navegador: null,
  estandar: 'Barra superior: estándar',
  translucida: 'Barra superior: translúcida. Reinstala la app para quitar la franja borrosa',
} as const

// Trae el SQL de reparación: sólo se carga al abrir Acerca de.
const EstadoBase = lazy(() => import('@/components/EstadoBase'))

export function AcercaDe() {
  const { hash } = useLocation()
  // Desde el aviso de Inicio se llega directo a «Estado de la base».
  useEffect(() => {
    if (hash === '#estado-base') document.getElementById('estado-base')?.scrollIntoView({ block: 'start' })
  }, [hash])
  const navigate = useNavigate()
  // Diagnóstico de la franja borrosa de iOS: dice con qué ajuste quedó instalada.
  const barra = isIOS() ? BARRA[modoBarra()] : null

  return (
    <div className="flex flex-col pb-8 animate-[fade-in_300ms_ease-out]">
      {/* Header */}
      <header className="flex items-center px-4 pb-2 pt-4 lg:pt-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Volver"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-bg-elevated text-text-secondary shadow-card transition-colors hover:bg-bg-secondary"
        >
          <IconChevronLeft size={18} />
        </button>
        <h1 className="mx-auto font-display text-lg font-bold tracking-tight text-text">
          Acerca de
        </h1>
        <div className="w-10" />
      </header>

      {/* Hero */}
      <div className="px-4 pt-2">
        <div
          className="relative overflow-hidden rounded-2xl p-6 text-white"
          style={{ background: 'linear-gradient(135deg, #2A4BFF 0%, #9B7BFF 100%)' }}
        >
          <div className="absolute -right-8 -top-8 h-36 w-36 rounded-full bg-white/10" />
          <div className="absolute -bottom-6 -left-4 h-24 w-24 rounded-full bg-white/8" />
          <div className="relative flex flex-col gap-1">
            <p className="font-display text-3xl font-extrabold tracking-tight">Fortnight</p>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-xs font-bold">
                v{VERSION}
              </span>
              <span className="text-xs text-white/70">Versión actual</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-white/85">
              Tu app de finanzas personales para el contexto mexicano. Sueldo catorcenal,
              sin APIs bancarias, sin fricción.
            </p>
            {barra && <p className="mt-1 text-xs text-white/80">{barra}</p>}
          </div>
        </div>
      </div>

      {/* Estado de la base: qué le falta y cómo repararla */}
      <div id="estado-base" className="scroll-mt-4">
        <SectionHeader icon={IconDatabase}>Estado de la base</SectionHeader>
        <div className="px-4">
          <Suspense fallback={<Card className="text-[13px] text-text-secondary">Revisando tu base…</Card>}>
            <EstadoBase />
          </Suspense>
        </div>
      </div>

      {/* Qué es */}
      <SectionHeader icon={IconSparkles}>Por qué existe</SectionHeader>
      <div className="px-4">
        <Card className="flex flex-col gap-3 text-[13px] leading-relaxed text-text-secondary">
          <p>
            Las apps de finanzas asumen que tu banco tiene API pública y que cobras mensual.
            En México, fintechs como Nu, Plata o Klar no exponen APIs, y la mayoría de los
            trabajadores cobra cada catorcena.
          </p>
          <p>
            Fortnight resuelve esto con entrada manual optimizada para velocidad (editar
            saldo en menos de 10 segundos), proyecciones de deuda con ciclo catorcenal, y
            consciencia del ciclo de corte y pago de tarjetas.
          </p>
        </Card>
      </div>

      {/* Privacidad */}
      <SectionHeader icon={IconShieldLock}>Privacidad</SectionHeader>
      <div className="px-4">
        <Card className="flex flex-col gap-2">
          <PrivacyRow label="Sin analytics de terceros" ok />
          <PrivacyRow label="Sin tracking" ok />
          <PrivacyRow label="Tus datos solo van a Supabase (PostgreSQL)" ok />
          <PrivacyRow label="RLS activo en todas las tablas" ok />
          <PrivacyRow label="Exporta tus datos completos en JSON" ok />
        </Card>
      </div>

      {/* Stack */}
      <SectionHeader icon={IconCode}>Construido con</SectionHeader>
      <div className="px-4">
        <Card className="overflow-hidden p-0">
          {STACK.map((item, i) => (
            <div
              key={item.label}
              className={
                'flex items-center justify-between px-4 py-3 ' +
                (i < STACK.length - 1 ? 'border-b border-bg-secondary' : '')
              }
            >
              <span className="text-[13px] font-semibold text-text">{item.label}</span>
              <span className="rounded-md bg-bg-secondary px-2 py-0.5 text-[11px] font-bold text-text-tertiary">
                {item.role}
              </span>
            </div>
          ))}
        </Card>
      </div>

      {/* Historial */}
      <SectionHeader icon={IconBrandGithub}>Historial de versiones</SectionHeader>
      <div className="px-4">
        <Card className="flex flex-col gap-3">
          <VersionRow
            version="1.27.0"
            date="31 dic 2026"
            current
            notes={[
              'Nuevo reporte de gastos en Plan: cuánto llevas, en qué categorías y comercios, y cómo se compara con tu promedio',
              'Todo se toca: un mes, una categoría o un comercio filtra lo demás, hasta llegar al movimiento',
              '"Me toca" descuenta lo que otros te deben; "Pagué" es todo lo que salió',
              'Puedes verlo por mes o por catorcena, y contar tus compras a meses por mensualidad o completas',
              'Te dice qué cuentas cambiaron sin detalle, para que sepas cuál estado de cuenta falta',
              'Pregúntale a Claude cuánto gastaste: usa las mismas cifras',
            ]}
          />
          <VersionRow
            version="1.26.0"
            date="30 dic 2026"
            notes={[
              'Divide un cargo que ya tienes en dos toques: eliges con quién y si es mitad, todo u otro monto. No se crea otro movimiento ni cambian tus saldos',
              '"Por identificar" te pregunta por los restaurantes, viajes y Uber que quizá pagaste por varios',
              'Si ya lo habías anotado en Préstamos, lo liga en vez de repetirlo',
              'Un depósito puede ser alguien pagándote lo que te debía: abona su deuda y no cuenta como ingreso',
              'El detalle de cada movimiento te dice cuál es tu parte',
            ]}
          />
          <VersionRow
            version="1.25.0"
            date="24 dic 2026"
            notes={[
              '"Por identificar" agrupa por comercio lo que no tiene categoría. Aceptas la sugerencia con un toque y se recuerda para lo que llegue',
              'Puedes crear tus propias categorías, con color e ícono. Restaurantes puede ser parte de Comida',
              'Pagar tu tarjeta desde débito ya no se cuenta como otro gasto: une los dos movimientos y tus saldos no cambian',
              'Movimientos tiene búsqueda y un filtro para ver lo que está sin categoría',
              'Desde Claude puedes importar capturas y movimientos sueltos, y pedirle que clasifique tus gastos',
            ]}
          />
          <VersionRow
            version="1.24.2"
            date="23 dic 2026"
            notes={['Tus conversaciones abiertas con Claude ya no fallan cuando Fortnight se actualiza']}
          />
          <VersionRow
            version="1.24.1"
            date="22 dic 2026"
            notes={[
              'Al importar un estado de cuenta, tus compras a meses se reconocen aunque les hayas puesto otro nombre, otra fecha o el monto redondeado. Ya no se repiten',
              'Si tu plan no dice lo mismo que el banco, puedes corregirlo al importar: el total, los meses y lo que falta. Tu nombre se queda',
              'Las bonificaciones que el banco aplica a una compra a meses ya se descuentan',
              'El aviso de pago usa la fecha límite y la cifra de tu estado importado, y no te avisa si el banco pide $0',
              'Puedes deshacer una importación desde cualquier conversación con Claude',
            ]}
          />
          <VersionRow
            version="1.24.0"
            date="19 dic 2026"
            notes={[
              'Importa tus estados de cuenta desde Claude: movimientos, compras a meses y las cifras del corte. Claude te muestra qué va a agregar y nada se guarda hasta que dices que sí',
              'Subir el mismo estado otra vez no duplica nada, y lo que ya habías capturado se reconoce en vez de crearse de nuevo',
              'Las mensualidades de MSI ya no se cuentan como gasto, y los planes que ya tenías se ligan solos',
              'El ajuste al corte respeta el saldo que fijaste después; si algo no te gusta, se deshace completo',
              'Si el banco movió la fecha de corte, la app igual usa sus cifras y su fecha límite real',
            ]}
          />
          <VersionRow
            version="1.23.0"
            date="16 dic 2026"
            notes={[
              'Claude puede registrar gastos, ingresos y saldos si le das permiso de «Leer y registrar»',
              'Lo que registra una IA lleva la marca «IA» en Movimientos',
            ]}
          />
          <VersionRow
            version="1.22.0"
            date="15 dic 2026"
            notes={[
              'Conecta Fortnight a Claude: desde Claude puedes preguntar por tus cuentas, saldos, fechas de corte y de pago',
              'Tú eliges qué puede hacer: sólo leer, o leer y registrar. Viene en sólo lectura',
              'Claude nunca ve tus credenciales de bancos ni tus notificaciones, y no puede cambiar tu perfil',
            ]}
          />
          <VersionRow
            version="1.21.0"
            date="15 dic 2026"
            notes={[
              'Elige qué te avisamos, tipo por tipo: fecha límite de pago de tus tarjetas, fecha de corte, gastos fijos (renta, luz, agua, internet), suscripciones (Netflix, Spotify), día de cobro y préstamos',
              'Nuevo aviso el día que corta tu tarjeta. Viene apagado; actívalo en Perfil si te sirve',
              'Los gastos fijos y las suscripciones ahora se avisan por separado, cada uno con su monto',
              'Si tenías apagado «Pago próximo», tus avisos de tarjetas, gastos fijos y suscripciones siguen apagados',
              'Se quitaron los interruptores de «Avance de meta» y «Misión diaria», que no mandaban nada',
            ]}
          />
          <VersionRow
            version="1.20.0"
            date="15 dic 2026"
            notes={[
              'Notificaciones en tu teléfono, aunque la app esté cerrada, en iPhone (con Fortnight instalada en tu pantalla de inicio) y en Android. Actívalas en Perfil → Notificaciones o desde el aviso en Inicio',
              'Te avisan cuando vence tu tarjeta (un día antes y el mismo día), un día antes de tus gastos fijos y suscripciones con su monto, el día que te pagan, y al momento cuando alguien agrega un préstamo o gasto contigo, te paga o se conecta',
              'Cada tipo tiene su interruptor en Perfil, y con «Enviar una de prueba» compruebas que te llegan. Tocar una notificación te lleva a su pantalla, y el ícono de la app muestra cuántos avisos tienes sin leer',
              'Al cerrar sesión, ese teléfono deja de recibir tus avisos',
            ]}
          />
          <VersionRow
            version="1.19.2"
            date="15 dic 2026"
            notes={[
              'Las actualizaciones de tu base de Supabase ahora se aplican solas al publicar una versión nueva, en orden y una sola vez. Ya no hay que correr SQL a mano',
            ]}
          />
          <VersionRow
            version="1.19.1"
            date="15 dic 2026"
            notes={[
              'Si algo no se guarda, la app ahora dice por qué (sin conexión, sesión vencida, a tu base le falta una actualización…) con su código, en vez de «Hubo un problema al guardar»',
              'Nuevo «Estado de la base» en Acerca de: revisa si a tu base de Supabase le falta alguna actualización o si quedó en desorden, y te da el SQL para repararla, archivo por archivo. Si algo falta, Inicio te avisa con una línea',
              'Reparación 040: si corriste las migraciones de la más nueva a la más vieja, la base quedaba con reglas viejas. Pagar una tarjeta fallaba, editar un movimiento no ajustaba el saldo y crear un grupo fallaba. Correr la 040 lo deja todo como debe',
              'Una cuenta se guarda aunque a tu base le falte una columna opcional; si era algo que elegiste (como el estado de cuenta), te dice qué actualización falta',
            ]}
          />
          <VersionRow
            version="1.19.0"
            date="1 nov 2026"
            notes={[
              'El estado de cuenta ahora es opcional, por tarjeta, y viene apagado. Sin él, la app usa sólo tus saldos y fechas: el aviso de Inicio dice cuándo vence tu tarjeta y "Pagar" te deja poner el monto que quieras, sin cifras calculadas que no cuadran cuando no registras todo',
              'Si registras todos los movimientos de una tarjeta, enciende "Calcular mi estado de cuenta" al editarla o desde su estado de cuenta. Encendido tienes el pago para no generar intereses, lo que te falta y tus MSI marcados con tus pagos (primero lo más viejo, como el banco). Apagado, tus MSI avanzan por fechas',
              'Si anotaste una compra a meses como gasto normal, ábrela en Movimientos y toca "Fue a meses: convertir". Al registrar algo a meses, si ya tienes un gasto parecido en esa tarjeta te pregunta si es ese, para no contar la compra dos veces',
              'Tu score ya se mueve: mide dónde estás (efectivo de colchón, uso de tus tarjetas y deuda contra tu ingreso) y cuánto avanzaste en los últimos 30 días. Pagar deuda o juntar efectivo lo sube. Lleva un decimal, al tocarlo ves qué lo mueve, e Inicio y Perfil dicen la misma cifra',
              'Inicio más limpio: tu nivel y tu racha van en un chip junto al saludo, el mes sin deuda va en tu balance y queda una sola misión, discreta, al final. Se quitaron las misiones que se ganaban solas',
              'Préstamos tiene su lugar en la barra de abajo. Tu perfil se abre tocando tu foto en Inicio',
              'En Cuentas, los MSI tienen su pestaña y un resumen arriba de tus cuentas que te lleva directo. "Conecta tu banco" ya no está en la pantalla: sale al agregar una cuenta',
              'La franja borrosa de arriba: ahora hay un fondo sólido detrás del reloj, aunque tu app esté instalada con el ajuste viejo de la barra',
              'Tu foto y los logos de bancos y marcas ya no cambian al cargar (antes salía un momento la foto de Google o un cuadro en blanco), y se guardan para la siguiente vez',
              'En el calendario, un pago de tarjeta sale una sola vez y una compra con tarjeta cuenta como gasto. Las tarjetas tienen "Pago mínimo (% del saldo)" para el cálculo del mínimo',
            ]}
          />
          <VersionRow
            version="1.17.0"
            date="16 oct 2026"
            notes={[
              'Tus tarjetas ahora tienen estado de cuenta, calculado como lo hace el banco: saldo al corte, las mensualidades MSI que aún no se cobran, el pago para no generar intereses, lo que llevas pagado y lo que te falta',
              'El aviso de Inicio dice lo que te falta de tu estado de cuenta, no el saldo completo (que incluía todos tus meses futuros y las compras después del corte). Cuando pagas, desaparece',
              '"Pagar" ya registra un pago de verdad: eliges cuánto (para no generar intereses, el mínimo, todo el saldo u otro monto) y de qué cuenta sale. Baja la deuda de la tarjeta y el saldo de esa cuenta en un solo movimiento, que no cuenta como ingreso ni como gasto',
              'Si bajas el saldo de una tarjeta a mano, te pregunta si fue un pago y de qué cuenta salió; si lo subes, si son compras de antes del corte, para que entren en el estado de cuenta que toca. "Ingreso" en una tarjeta ahora es "Pago a la tarjeta" o "Reembolso", sin pedirte categoría de salario',
              'Si tu banco dice otra cifra, la capturas en el estado de cuenta y manda sobre el cálculo. Las tarjetas con gracia larga, como Plata, muestran sus dos estados abiertos',
              'El calendario y la proyección usan la misma cifra: un pago ya hecho sale en cero, y el pago ya no se resta dos veces. El día de pago tiene botón "Pagar"',
              'Corregido: un préstamo, un abono o un gasto compartido pagado con tarjeta bajaba su deuda en vez de subirla. Una tarjeta con saldo a favor ya no sale como deuda',
              'Los pagos de tarjeta se ven como "Pago de tarjeta" en Movimientos; borrarlo o cambiarle la fecha mueve las dos cuentas. Las misiones, tu score y la tendencia de 7 días cuentan tus pagos y tus compras con tarjeta como lo que son',
              'El aviso por correo ya no te manda el saldo completo como "saldo pendiente", no te avisa si ya pagaste, y la notificación en la app llega aunque tengas el correo apagado',
            ]}
          />
          <VersionRow
            version="1.16.0"
            date="13 oct 2026"
            notes={[
              'Una conexión con una persona ya no se muestra como grupo: arriba sale su nombre (antes podía salir el tuyo, porque el nombre lo ponía quien creó la conexión desde su lado)',
              '"Saldar todo", liquidar y el historial dicen con quién ("Tú → Toño"), nunca "Yo" de la otra persona',
              'Al agregar un gasto en una conexión eliges "Mitad y mitad", "Te debe todo" u "Otro reparto". Los métodos de grupo siguen en "Otro reparto"',
              'Tus préstamos anotados con el nombre de alguien ya se ligan a su conexión aunque la haya creado él: no más dos tarjetas de la misma persona',
              'Los movimientos de tu cuenta dicen "Liquidación con Toño" en vez de mezclar el nombre del grupo',
              'La franja borrosa de arriba: si tu app quedó instalada con el ajuste viejo de la barra, ahora te lo dice y te explica cómo quitarla. Al abrir fortnight en Safari se carga sola la versión nueva, para que al reinstalar quede bien',
            ]}
          />
          <VersionRow
            version="1.15.0"
            date="12 oct 2026"
            notes={[
              'Los meses sin intereses avanzan solos: cada mensualidad entra en un corte de tu tarjeta y vence en su fecha de pago. Cuando pasa la fecha límite, cuenta como pagada. Ya no hay que tocar "Marcar mes pagado"',
              'Cada plan dice en cuál vas ("Mensualidad 4 de 12"), si ya está en tu estado de cuenta y cuándo vence. Se actualiza solo, aunque la app se quede abierta',
              'Toca un plan para verlo mes por mes, con el porqué de cada uno, y corrige cualquiera: marcar pagada, "no la pagué" o volver a lo que digan las fechas. También puedes liquidar el resto',
              'En vez de "pagos ya hechos" ahora capturas la fecha de compra, y la vista previa te dice la primera mensualidad, en cuál vas y cuándo termina',
              'Editar un plan ajusta el cargo de la tarjeta por la diferencia (ya no resta dos veces lo pagado), y te avisa antes de guardar. Borrar un plan con pagos ya no baja el saldo de más',
              'El calendario pone cada mensualidad en su fecha real, con "Ya la pagué" y "Ver plan". El pago de cada tarjeta lleva sólo las mensualidades de ese estado de cuenta',
              'Pagar tu estado de cuenta antes de la fecha límite ya no dispara el aviso de "falta registrar un gasto"',
              'Borrar el cargo de una compra a meses en Movimientos te explica qué pasa y te lleva al plan',
              'Ahora puedes editar cualquier movimiento (monto, fecha, cuenta, categoría y nota) sin borrarlo y volver a crearlo. Antes de guardar te dice cómo cambia el saldo; si lo mueves a una tarjeta, el signo se ajusta solo',
            ]}
          />
          <VersionRow
            version="1.14.0"
            date="12 oct 2026"
            notes={[
              'El enlace para invitar ya se ve: en la ficha de una persona con préstamos hay "Invitar a … a conectarse", al crear un grupo se abre solo, y dentro de un grupo dice quién falta por entrar con su cuenta',
              'El enlace se muestra escrito, con "Compartir" y "Copiar" por separado. Cancelar la hoja de compartir ya no lo copia a escondidas',
              'Si abres una invitación y entras con correo y contraseña, ya no se pierde. Y una invitación 1:1 ya no se convierte en un grupo de tres',
              'Desde tu primer día puedes agregar tarjetas de crédito: Cuentas muestra débito y crédito siempre, y el formulario deja cambiar entre los dos',
              'Corregido: el límite de crédito con comas ("50,000") se guardaba vacío, y un día de pago escrito y luego oculto dejaba el botón "Crear" sin responder',
              'En "Reordenar" eliges qué va primero, débito o crédito, y se guarda en todos tus dispositivos. Mover una tarjeta ahora es instantáneo',
              'Fechas de pago con días de gracia largos (como Plata) ya no se pierden del calendario, y los días que faltan para pagar ya no se saltan un ciclo',
            ]}
          />
          <VersionRow
            version="1.13.1"
            date="4 oct 2026"
            notes={[
              'Corregido el buscador de movimientos: buscar "gas" devolvía todo lo que pagaste tú, porque "gas" está dentro de "pagaste". Ahora busca por inicio de palabra: "gas" encuentra gasolina y gas, pero no pagaste',
              'En la lista, la persona que agregó el gasto se ve con su cara y su nombre, sin cortarse; la etiqueta "Registrado" pasa a otra línea si no cabe',
              'Los cuatro filtros caben en una sola línea, y se quitó la X duplicada del buscador',
            ]}
          />
          <VersionRow
            version="1.13.0"
            date="4 oct 2026"
            notes={[
              'Agregar ahora es una sola hoja con cuatro tipos: Gasto, Ingreso, Préstamo y A meses. Antes los préstamos y las compras a meses vivían en otras pantallas',
              'Se quitó el teclado numérico de pantalla: son campos normales con teclado decimal, listas desplegables para categoría y cuenta, y la fecha',
              'Ya no se corta: el botón de guardar queda fijo abajo y el resto se desplaza. Probado de 320 a 390 px de ancho, incluso con el teclado abierto',
              'Recuerda tu última categoría y cuenta, y abre con el cursor en el monto',
              'Te avisa cuando la cuenta es una tarjeta: el gasto sube la deuda y el ingreso es un pago que la baja',
              'Compras a meses desde el mismo lugar: el plazo se elige de una lista, y "Pagos ya hechos", el tipo de plan y la fecha de inicio quedan en "Más opciones"',
              'Al guardar se cierra solo y te avisa con el monto, la cuenta y tus puntos. Sin pantalla extra',
              'Los gastos e ingresos también llevan fecha, para distinguir el día en que gastaste del día en que lo anotaste',
            ]}
          />
          <VersionRow
            version="1.12.0"
            date="4 oct 2026"
            notes={[
              'El detalle de una conexión dice tu saldo una sola vez y en grande, con el botón de saldar al lado. Antes la misma cifra salía cinco veces antes de llegar al primer gasto',
              'Buscador de movimientos: por descripción, persona, monto o fecha ("wings", "$270", "23 sep"). Con filtros Te deben, Debes y Saldados, y una línea que suma lo que ves',
              'Los movimientos van en una sola lista por día, del más reciente al más antiguo. Un gasto registrado otro día lo avisa: "Registrado 4 oct"',
              'Ahora eliges la fecha del gasto al registrarlo, y en los préstamos también. El día del gasto y el día del registro ya no se confunden',
              'Los gastos nuevos aparecen al instante, sin esperar al servidor; si falla, se quitan solos',
              'Más contraste en el texto pequeño: el gris claro y el verde sobre blanco no llegaban al mínimo de lectura',
              'Las etiquetas de los campos ahora enfocan su campo al tocarlas y los lectores de pantalla las anuncian',
              'El botón de guardar de los formularios en ventana queda fijo abajo',
              'Corregido: la fecha por omisión de un gasto se calculaba en horario UTC y a las 6 pm en CDMX ya salía como mañana',
            ]}
          />
          <VersionRow
            version="1.11.0"
            date="24 sep 2026"
            notes={[
              'Ya puedes saldar un gasto compartido por separado: ábrelo y toca "Saldar mi parte". La liquidación sale ya rellenada con quién, a quién y cuánto',
              'Un gasto saldado se marca como tal en la lista, y su pago dice qué gasto saldó',
              'Quitamos la franja borrosa de arriba de la pantalla: era el efecto de iOS sobre la barra de estado transparente',
            ]}
          />
          <VersionRow
            version="1.10.3"
            date="24 sep 2026"
            notes={[
              'La categoría de un gasto compartido ya se elige con una lista desplegable: la fila de píldoras se cortaba en el borde y no había forma de llegar a las de la derecha',
              'En la lista del grupo ahora ves la cara de quien agregó cada gasto, en vez de un "· Añadi…" cortado al final de la línea',
            ]}
          />
          <VersionRow
            version="1.10.2"
            date="24 sep 2026"
            notes={[
              'En un grupo, cada gasto ahora enseña primero lo tuyo: "Debes $85" en grande y "de $170.00" pequeñito debajo',
              'Antes veías el importe completo de la operación, y eso hacía creer que las deudas eran más grandes de lo que son',
              'Las liquidaciones también dicen de qué lado estás en vez de salir todas en verde',
              'Si sumas lo que ves fila por fila, te da exactamente tu saldo de arriba',
            ]}
          />
          <VersionRow
            version="1.10.1"
            date="13 sep 2026"
            notes={[
              'Logos de verdad en tus suscripciones: Spotify, Claude, Apple, Telcel, Netflix, Amazon, HBO Max, Disney+, ChatGPT, YouTube y muchas más',
              'Los cargos que ya tenías guardados los reconocen por su nombre: no tienes que editarlos para que aparezca el logo',
              'Al escribir el nombre ya te detectamos la marca, sin buscar el chip entre cuarenta',
              'El buscador entiende apodos: escribe "gpt" u "office" y encuentra lo que buscas',
            ]}
          />
          <VersionRow
            version="1.10.0"
            date="13 sep 2026"
            notes={[
              'La renta que registras ahora aparece dentro de la partida Renta de tu presupuesto, con su monto y su día. Lo mismo con servicios y con lo que agregues',
              'Corregido: la partida de Suscripciones estaba mostrando la renta dentro, porque tomaba el total de todos los cargos',
              'Cada cargo dice a qué partida de tu plan va, y cada partida enseña de qué cargos está hecha',
              'Logos de verdad para CFE, Telmex, Totalplay, izzi, Megacable y más, igual que en cuentas. Al elegir proveedor se llena el nombre y la categoría',
              'En el calendario, un gasto fijo con proveedor enseña su logo en vez de un icono genérico',
            ]}
          />
          <VersionRow
            version="1.9.1"
            date="13 sep 2026"
            notes={[
              'Corregido un error de ayer: un gasto fijo de una categoría que tu plan usa en dos sobres liberaba presupuesto de ambos, y te mostraba más disponible del que tienes',
              'Al escribir el nombre del gasto ya te elegimos la categoría, que es lo que lo enlaza con tu plan',
              'El formulario ahora te dice cuánto aparta tu plan para esa categoría, y qué pasa si la dejas vacía',
              'Puedes enlazar con cualquier categoría, no sólo las fijas: tu plan también presupuesta despensa y transporte',
            ]}
          />
          <VersionRow
            version="1.9.0"
            date="12 sep 2026"
            notes={[
              'Ya puedes registrar tus gastos fijos con su día: la renta, la luz, el internet. Aparecen en el calendario y cuentan en los egresos del mes',
              'Si el gasto fijo lleva categoría, se descuenta de lo que el plan ya le presupuestaba, así no se resta dos veces de tu disponible',
              'El calendario ya no cuenta los días de otros meses: septiembre decía tres pagos donde hay dos, porque uno era del 1 de octubre',
              'Ahora el mes dice cuántos pagos recibes, en vez de tener que contar celdas',
              'Corregido el total de suscripciones, que en vez de sumar pegaba los montos uno tras otro',
            ]}
          />
          <VersionRow
            version="1.8.3"
            date="12 sep 2026"
            notes={[
              'Los formularios en ventana ya se pueden desplazar en el celular: el botón de guardar estaba ahí abajo, pero no había forma de llegar a él',
              'Si amplías la pantalla, las ventanas ahora se colocan sobre lo que estás viendo en vez de quedarse fuera de cuadro y dejarte atascado',
              'El teclado ya no tapa el formulario',
              'El aviso de gastos a meses sin registrar ahora dice qué significa y trae el botón para arreglarlo de un toque',
            ]}
          />
          <VersionRow
            version="1.8.2"
            date="12 sep 2026"
            notes={[
              'Arreglada la caída de Inicio y Proyección: dos partes de la misma pantalla se peleaban por la misma conexión de tiempo real y tiraban la vista entera',
              'Ese era también el fallo de la versión de ayer. Ya no se puede repetir: el nombre de cada conexión lo pone la app, no quien la usa',
              'Si el tiempo real falla, la pantalla sigue funcionando: los datos ya llegaron, sólo dejan de refrescarse solos',
            ]}
          />
          <VersionRow
            version="1.8.1"
            date="12 sep 2026"
            notes={[
              'Arreglada la pantalla en blanco al actualizar: si la app se queda sin poder cargarse, ahora se limpia y vuelve sola en vez de dejarte mirando un hueco',
              'El mes libre de deuda vuelve, y esta vez sale de tus números: antes daba siempre seis meses, con cualquier deuda y para cualquiera',
              'Los días del calendario ya no se tocan entre sí, y el aro de hoy no se encima con el día siguiente',
              'Si tu frecuencia de pago trae un valor raro ya no se cae la pantalla: se usa catorcenal y sigue funcionando',
            ]}
          />
          <VersionRow
            version="1.8.0"
            date="12 sep 2026"
            notes={[
              'Ya puedes entrar con correo y contraseña, además del enlace mágico y de Google',
              'Si se te olvida, hay recuperación por correo: pides el enlace y eliges una contraseña nueva',
              'Al cambiar tu contraseña cerramos la sesión en los demás dispositivos',
              'Mínimo 10 caracteres, con medidor de fuerza y botón para ver lo que escribes',
            ]}
          />
          <VersionRow
            version="1.7.6"
            date="11 sep 2026"
            notes={[
              'Si algo falla al dibujar una pantalla, la app ahora te lo dice y te ofrece recargar, en vez de quedarse en blanco',
              'El aviso incluye el error exacto para que puedas copiarlo y mandárnoslo desde el teléfono',
              'Añadida una salida para limpiar la caché cuando el problema es una actualización a medias',
            ]}
          />
          <VersionRow
            version="1.7.4"
            date="11 sep 2026"
            notes={[
              'Corregida la barra de navegación en iPhone: se despegaba y aparecía a media pantalla, y subía más cuanto más bajabas',
              'La app ya no desplaza la página entera, sólo el contenido, que es lo que impedía que la barra se quedara en su sitio',
              'Abrir un cuadro de diálogo ya no manda el fondo al principio: al cerrarlo sigues donde estabas',
              'Al cambiar de pestaña vuelves arriba, en vez de aparecer a media pantalla',
            ]}
          />
          <VersionRow
            version="1.7.3"
            date="11 sep 2026"
            notes={[
              'El aviso de instalar ya sólo aparece donde de verdad se puede instalar: en Firefox de escritorio y en Safari viejo ya no dice nada',
              'Las instrucciones ahora coinciden con tu navegador: iPhone, iPad, Mac (Añadir al Dock), Android y Firefox tienen cada uno las suyas',
              'En Chrome de iPhone o dentro de WhatsApp te decimos que la abras en Safari, en vez de describirte un menú que ahí no existe',
              'Los iPad ya se reconocen: se declaran como Mac y antes se quedaban sin el aviso',
            ]}
          />
          <VersionRow
            version="1.7.2"
            date="11 sep 2026"
            notes={[
              'Los montos ya aceptan centavos: escribir 574.5 daba "valor inválido, los más cercanos son 574 y 575"',
              'También aceptan coma decimal, separador de miles y el signo de pesos: 574,5 · 1,234.50 · $1,326.00',
              'El monto por catorcena sólo admitía múltiplos de 100. Ya acepta cualquier cifra',
              'Ya no puedes registrar más pagos hechos que meses del plan, que dejaba la deuda en negativo',
              'Una compra de $574.50 a 4 meses se carga por $574.50 exactos, no por $574.52 de redondeo',
            ]}
          />
          <VersionRow
            version="1.7.1"
            date="11 sep 2026"
            notes={[
              'Arreglado en computadora: los cuadros de diálogo se quedaban pegados al borde de abajo y no dejaban llegar al botón de guardar',
              'Ahora se centran en pantalla, y la rueda del ratón funciona en cualquier parte, no sólo dentro del cuadro',
              'Alcanza a los 27 diálogos de la app, no sólo al de agregar gastos a meses',
              'Los avisos ya no flotan en el vacío en pantallas grandes',
            ]}
          />
          <VersionRow
            version="1.7.0"
            date="11 sep 2026"
            notes={[
              'Al registrar un gasto a meses ahora decides si se carga a la tarjeta. Por defecto sí: tu deuda sube, como pasó de verdad al comprar',
              'Si el saldo que capturaste ya salió del app del banco y ya incluye esa compra, elige "Sí, ya está" y no tocamos nada',
              'Antes ninguna de las dos cosas ocurría: el plan a meses quedaba suelto y tu tarjeta podía decir $0 mientras debías miles a meses',
              'Y si tus cifras no cuadran, la app te lo dice: te avisa cuánto falta en el saldo de esa tarjeta para cubrir lo que llevas a meses',
            ]}
          />
          <VersionRow
            version="1.6.6"
            date="10 sep 2026"
            notes={[
              'La semana ahora va de lunes a domingo, como se usa en México: el fin de semana queda junto al final de la fila y ya no partido entre las dos orillas',
              'Las misiones semanales cuentan tu avance sobre esa misma semana. Antes contaban los últimos 7 días, así que un miércoles todavía te sumaban gastos de la semana pasada',
              'El "esta semana" del score ya mide la semana: antes comparaba contra el inicio del historial de 30 días',
            ]}
          />
          <VersionRow
            version="1.6.5"
            date="10 sep 2026"
            notes={[
              'El día de pago manda: si te pagan y además vence una tarjeta, el día se pinta de verde',
              'Cada día muestra el logo o el icono de lo que pasa, ya no puntitos de color que no decían nada',
              'Tus movimientos manuales se agrupan en una sola marca gris y discreta: ya sucedieron, no cambian el plan',
              'En Inicio, la semana usa los mismos colores que el calendario y hoy se marca con un aro, para no tapar su propio evento',
            ]}
          />
          <VersionRow
            version="1.6.4"
            date="10 sep 2026"
            notes={[
              'Vincular banco queda marcado como próximamente: seguimos afinando la conexión con los bancos mexicanos y preferimos activarla cuando esté lista de verdad',
              'Mientras tanto, agregar una cuenta a mano sigue tomando menos de 10 segundos',
            ]}
          />
          <VersionRow
            version="1.6.3"
            date="14 jul 2026"
            notes={[
              'Corregido el icono en iPhone: tenía fondo transparente y iOS lo descartaba, mostrando una "F" en vez del logo. Si ya lo tienes así, borra el acceso de tu pantalla de inicio y vuelve a añadirlo',
              'El calendario ahora colorea solo los días que importan: cuándo te pagan, cuándo corta y cuándo vence cada tarjeta',
              'Los movimientos y suscripciones pasan a ser un punto discreto, ya no tiñen el día',
              'El día de hoy se marca con un aro, para no tapar el color de su propio evento',
            ]}
          />
          <VersionRow
            version="1.6.2"
            date="14 jul 2026"
            notes={[
              'El calendario ahora muestra el logo de cada tarjeta directamente en el día, en vez de puntos de color',
              'En Inicio ves la semana actual con sus pagos, además de la lista de próximos pagos',
              'Quitamos el resumen de "te queda hasta tu próximo pago": ocupaba espacio sin decirte nada útil',
            ]}
          />
          <VersionRow
            version="1.6.1"
            date="14 jul 2026"
            notes={[
              'El resumen del calendario ahora dice con claridad hasta qué día te tiene que durar el dinero y cuánto llevas comprometido',
              'Los eventos de tus tarjetas muestran el logo del banco, para reconocerlos sin tener que recordar colores',
            ]}
          />
          <VersionRow
            version="1.6.0"
            date="14 jul 2026"
            notes={[
              'Nuevo calendario en Proyección: ves en un mes cuándo te pagan, cuándo corta y cuándo se paga cada tarjeta, tus suscripciones y tus mensualidades',
              'Toca cualquier día para ver el detalle, con etiquetas y montos, y filtra por tipo desde la leyenda',
              'Te dice cuánto te queda realmente hasta tu próximo pago, y marca en rojo los días en que no alcanzaría',
              'En Inicio, el calendario sustituye a "Tu mes", que ahora vive al final',
              'Corregido: las tarjetas sin porcentaje de pago mínimo mostraban $0 a pagar; ahora aplican el 1.5% como estaba documentado',
            ]}
          />
          <VersionRow
            version="1.5.2"
            date="14 jul 2026"
            notes={[
              'La app abre más rápido: las tipografías ya no retrasan el primer texto en pantalla',
            ]}
          />
          <VersionRow
            version="1.5.1"
            date="14 jul 2026"
            notes={[
              'Si dos cuentas usan el mismo navegador, ya no pueden verse los datos guardados de la otra',
              'Al cerrar sesión sin conexión, tus datos guardados sí se borran del dispositivo',
              'Sin conexión ya no te saca al login si tu sesión seguía activa',
              'La app ya no puede incrustarse en otro sitio, y viaja siempre por HTTPS',
            ]}
          />
          <VersionRow
            version="1.5.0"
            date="14 jul 2026"
            notes={[
              'Richeto ya no interrumpe: te saluda la primera vez que entras a cada sección y después solo habla si lo tocas',
              'En iPhone la app instalada ya arranca con su pantalla de bienvenida en vez de una pantalla en blanco',
              'La ficha de instalación en Android ahora muestra vistas previas de la app',
            ]}
          />
          <VersionRow
            version="1.4.1"
            date="14 jul 2026"
            notes={[
              'Corregido un fallo que podía mover dinero en tu cuenta sin registrar el abono si la conexión se cortaba a media operación',
              'El icono de la app ya no se recorta mal en Android',
              'Cancelar la instalación ya no hace desaparecer el botón de instalar',
              'Los errores al entrar se muestran en español, y te avisa si es por falta de conexión',
              'En iPhone te decimos que entres con Google para que la app instalada quede con tu sesión',
              'Si la red no responde, las pantallas ya no se quedan cargando para siempre',
            ]}
          />
          <VersionRow
            version="1.4.0"
            date="14 jul 2026"
            notes={[
              'Ahora puedes instalar Fortnight desde la propia app, con guía paso a paso en iPhone',
              'Sin conexión ya ves tus últimos datos guardados, no solo la app vacía; y un aviso te dice cuándo estás sin red',
              'Las versiones nuevas ya no recargan solas a media captura: la app te avisa y tú decides cuándo actualizar',
              'Se puede volver a hacer zoom en toda la app',
              'Accesos rápidos a Movimientos, Préstamos y Plan al mantener pulsado el icono',
              'Al cerrar sesión se borran los datos guardados en el dispositivo',
            ]}
          />
          <VersionRow
            version="1.3.2"
            date="14 jul 2026"
            notes={[
              'Al desplegar un saldo ahora ves lo que lo compone: los gastos compartidos y los préstamos activos, no una tarjeta vacía',
              'Los préstamos saldados pasan a ser historial, discretos y al final; ya no son lo único visible',
            ]}
          />
          <VersionRow
            version="1.3.1"
            date="14 jul 2026"
            notes={[
              'Vuelve el detalle de cada préstamo: monto y saldo restante, concepto, fechas, historial de abonos y las acciones de abonar, saldar, editar, eliminar y recuperar',
              'Ahora puedes eliminar un abono mal registrado y el saldo se recalcula',
              'En Inicio cada saldo se despliega y muestra sus préstamos activos, con un botón para ir directo al detalle',
              'Tus préstamos privados vuelven a verse dentro de una conexión, marcados como no incluidos en el balance del grupo',
              'Los contactos con todo saldado ya no desaparecen: su historial sigue disponible',
            ]}
          />
          <VersionRow
            version="1.3.0"
            date="14 jul 2026"
            notes={[
              'Préstamos rediseñado estilo Splitwise: saldos claros por persona y grupo (te deben / debes), con acciones para saldar',
              'Categoría en los gastos compartidos: se asigna sola por el nombre (p. ej. "alitas" → Comida) y puedes cambiarla',
              'Toca un gasto para ver su detalle y reparto por persona; edítalo desde ahí',
              'En Inicio ahora ves un resumen de saldos por persona/grupo con foto; tócalo para ir al detalle',
            ]}
          />
          <VersionRow
            version="1.2.0"
            date="14 jul 2026"
            notes={[
              'Las relaciones con una persona ahora son conexiones 1‑a‑1 claras: sin lenguaje de "grupo" ni opción de agregar personas, con iconos de enlace',
              'Puedes recortar tu foto de perfil o de grupo al subirla, y tocar cualquier foto para verla en grande',
              'Correcciones de integridad en préstamos y conexiones: sin grupos duplicados, sin deuda doble al sincronizar, y al eliminar una conexión los préstamos sincronizados vuelven a tu lista',
            ]}
          />
          <VersionRow
            version="1.1.4"
            date="14 jul 2026"
            notes={[
              'Corregido de raíz: crear una conexión con una persona nueva ya no falla (el permiso de lectura no dejaba leer la conexión recién creada)',
            ]}
          />
          <VersionRow
            version="1.1.3"
            date="14 jul 2026"
            notes={[
              'Las misiones de score ya no se marcan como logradas si tu score no llega a la meta',
            ]}
          />
          <VersionRow
            version="1.1.2"
            date="9 jul 2026"
            notes={[
              'Los saldos con una persona se tratan como conexión directa 1-a-1, no como grupo',
              'Los errores muestran la causa real (antes se ocultaba en los mensajes de Supabase)',
            ]}
          />
          <VersionRow
            version="1.1.1"
            date="8 jul 2026"
            notes={[
              'Corregido: abrir grupo y saldar con personas nuevas ya no falla',
              'Se evita crear grupos duplicados al abrir el de un contacto',
              'Los errores muestran la causa real en vez de un mensaje genérico',
            ]}
          />
          <VersionRow
            version="1.1.0"
            date="8 jul 2026"
            notes={[
              'Sobrenombre en Perfil: el nombre que eliges se usa en toda la app y lo ven las personas conectadas',
              'Foto para los grupos, para identificarlos de un vistazo',
              'Reordena personas y grupos arrastrándolos; el orden se guarda y se sincroniza entre dispositivos',
              'Los grupos ahora se expanden en la lista: balances y movimientos sin entrar al detalle',
            ]}
          />
          <VersionRow
            version="1.0.2"
            date="7 jul 2026"
            notes={[
              'Los contactos conectados muestran su foto de perfil real',
              'Los gastos compartidos se desglosan y editan directamente en el card de cada persona',
              'KPIs y saldos en enteros — sin decimales descuadrados',
            ]}
          />
          <VersionRow
            version="1.0.1"
            date="7 jul 2026"
            notes={[
              'Relación 1:1 coherente: al conectarse una persona, sus préstamos se convierten en registros compartidos del grupo',
              'Sin duplicados: la sección Grupos es solo para 3+ personas; cada persona vive en un solo card',
              '"Saldar todo" ahora salda TODOS los préstamos (ambas direcciones) y refresca al instante',
              'Recientes muestra solo usuarios reales con cuenta conectada',
            ]}
          />
          <VersionRow
            version="1.0.0"
            date="6 jul 2026"
            notes={[
              'Versión estable — auditoría completa de sistema con todas las causas raíz corregidas',
              'XP arreglado: premios atómicos en servidor, sin reinicios ni parpadeos a nivel 1',
              'La fecha de pago ya se guarda siempre (incluso si navegas de inmediato)',
              'Foto de perfil funcional: el almacenamiento faltaba desde el inicio, ya existe',
              'Logo en el login y favicon nítido en pestaña y PWA instalada',
              'Diseño más limpio: sin barras de acento, colores unificados al sistema de tokens',
              'Estabilidad: sin recargas dobles, sin pantallas de error transitorias, "Saldar todo" robusto',
            ]}
          />
          <VersionRow
            version="0.10.0"
            date="6 jul 2026"
            notes={[
              'Cada persona ahora es un grupo: comparte enlace, divide gastos y ve su historial desde su card',
              '"Saldar todo": liquida todos los préstamos y gastos con una persona en un solo movimiento',
              'Trazabilidad total: cada préstamo, abono, edición y saldado queda en el historial del grupo',
              'KPIs renovados: balance neto con proporción, por cobrar/pagar y recuperado en 30 días',
              'Gráfica "Flujo de préstamos": cuánto prestas vs recuperas cada mes y lo que te deben al cierre',
            ]}
          />
          <VersionRow
            version="0.9.1"
            date="6 jul 2026"
            notes={[
              'Invitación por enlace: comparte el link del grupo y quien lo abre elige quién es o se agrega como nueva persona',
              'Contactos recientes: agrega a tu grupo gente de grupos anteriores con un toque',
              'Nuevo: editar gastos, renombrar grupo, agregar personas a grupos existentes y deshacer liquidaciones',
              'Corregido: miembros invitados ya pueden registrar gastos y liquidaciones en sus propias cuentas',
            ]}
          />
          <VersionRow
            version="0.9.0"
            date="5 jul 2026"
            notes={[
              'Grupos compartidos multi-usuario: invita amigos por correo y dividan gastos en tiempo real',
              'Historial de actividad por grupo: quién agregó, editó o eliminó cada gasto',
              'Notificaciones de grupo: gastos nuevos, pagos e invitaciones, con acceso directo',
              'Cualquier miembro puede registrar y editar gastos; los balances se mantienen coherentes para todos',
            ]}
          />
          <VersionRow
            version="0.8.0"
            date="3 jul 2026"
            notes={[
              'Mini split: grupos de gastos compartidos entre varias personas',
              'Repartición por igual, porcentaje, monto exacto o partes',
              'Simplificación de deudas: pagos mínimos sugeridos para saldar el grupo',
              'Los préstamos 1:1 existentes se conservan y conviven con los grupos',
            ]}
          />
          <VersionRow
            version="0.7.0"
            date="20 jun 2026"
            notes={[
              'Agregar gasto rediseñado: cuentas en grilla 2 columnas, todas las categorías visibles',
              'Bug crítico corregido: pantalla de éxito ya no destella y regresa al formulario',
              'XP y rachas arreglados: umbrales más accesibles (nivel 2 a los 100 XP)',
              'Fórmula de nivel unificada entre cliente y servidor',
            ]}
          />
          <VersionRow
            version="0.6.4"
            date="16 jun 2026"
            notes={[
              'Hero restaurado: balance neto como número principal, barra split Activos / Deuda',
              'Chip "Cuotas mensuales" (morado) muestra lo que debes cubrir este ciclo si tienes planes MSI activos',
              'Planes MSI muestran monto restante ($) en lugar del total, para comparar contra estado de cuenta',
            ]}
          />
          <VersionRow
            version="0.6.3"
            date="15 jun 2026"
            notes={[
              'Editar plan MSI: corrige meses pagados, monto, nombre — incluyendo deshacer "marcar mes pagado"',
              'Badge de tipo cambia de "0%" a "Sin interés" (eliminaba la confusión con el porcentaje de progreso)',
              'Chip "Este mes" en hero mostrando obligación mensual real (mensualidades MSI + saldo libre)',
            ]}
          />
          <VersionRow
            version="0.6.2"
            date="15 jun 2026"
            notes={[
              'Revertida la complejidad de deuda v0.5.0: APR, tipo de costo y % mínimo eliminados del formulario',
              'Error silencioso al guardar MSI corregido: ahora muestra toast de error con el mensaje real',
              'AccountCard simplificada: elimina línea de pago mínimo y buffer de prepago',
              'Hero restaurado con mini dashboard Activos / Deuda',
            ]}
          />
          <VersionRow
            version="0.5.0"
            date="10 jun 2026"
            notes={[
              'Inteligencia de deuda: clasificación stock vs flujo, APR, buffer de prepago y bandera MSI',
              'Columna is_zero_interest en planes a meses',
            ]}
          />
          <VersionRow
            version="0.4.1"
            date="7 jun 2026"
            notes={[
              'Préstamos: acciones siempre visibles, KPIs responsive, FAB contextual y ordenamiento por fecha',
            ]}
          />
          <VersionRow
            version="0.3.0"
            date="4 jun 2026"
            notes={[
              'Optimistic updates: crear/editar/eliminar cuentas, movimientos, préstamos y metas se refleja al instante',
              'Balance neto: la tendencia de 7 días ahora incluye ajustes de saldo',
              'Meses sin intereses (MSI): registra gastos a meses con progreso y monto mensual',
              'Correo de vencimiento: se envía automáticamente cada día vía cron de Vercel',
              'Misiones ampliadas: 9 misiones nuevas (categorizar, ajustar, préstamos, score, etc.)',
              'Próxima fecha de cobro en el hero de balance',
              'StatCards: barra superior de color en lugar de borde lateral',
              'Proyección: desglose de gastos con etiquetas claras y sección explicativa',
              'Fix: racha de días ya no se sobreescribe al reclamar misiones',
            ]}
          />
          <VersionRow
            version="0.2.9"
            date="25 may 2026"
            notes={[
              'Cuentas: reordena con el modo "Reordenar" y elige logo del banco + color de acento',
              'Movimientos: por defecto muestra los últimos 30 días; toca un movimiento para ver el detalle completo',
              'Atajo claro a Movimientos desde la lista de cuentas, sin ocupar otra pestaña',
            ]}
          />
          <VersionRow
            version="0.2.8"
            date="25 may 2026"
            notes={[
              'Saldos de crédito sincronizados ya se guardan y muestran en positivo',
              'Movimientos vive ahora como subtab dentro de Cuentas',
              'Tap a cualquier cuenta abre Movimientos prefiltrado por esa cuenta',
            ]}
          />
          <VersionRow
            version="0.2.7"
            date="25 may 2026"
            notes={[
              'Toca el score para ver el desglose completo: 5 señales con pesos y contribución',
              'Widget de banco: timeout explícito de 20 s en token + 15 s en script, mejor mensaje de error',
              'Bug: el script del widget ya se reinicializa al reintentar (no quedaba en estado de error)',
            ]}
          />
          <VersionRow
            version="0.2.6"
            date="25 may 2026"
            notes={[
              'Score financiero real: ahora mezcla utilización, liquidez, ahorro, racha y disciplina del plan',
              'Sparkline del score lee tu historial diario en lugar de un patrón sintético',
              'Marca tu meta principal con la estrella; se muestra primero en Plan y alimenta el "libre de deuda" del Resumen',
              'Misiones de la semana persisten en Supabase y otorgan XP al instante al completarse',
              'Card de Logros ahora navega al Perfil para ver tus logros completos',
            ]}
          />
          <VersionRow
            version="0.2.5"
            date="25 may 2026"
            notes={[
              'Tarjetas con pago hoy muestran "Pagar hoy" en lugar de "0 días"',
              'XP y racha vuelven a registrarse en cada movimiento',
              'Realtime activado para gamificación: streak y XP se actualizan al instante',
            ]}
          />
          <VersionRow
            version="0.2.4"
            date="25 may 2026"
            notes={[
              'Proyección lee fijos y variables del plan, no del onboarding',
              'Todos los items del presupuesto se pueden marcar como pagados',
            ]}
          />
          <VersionRow
            version="0.2.3"
            date="25 may 2026"
            notes={[
              'Proyección es la pestaña por defecto al abrir Plan',
              'Tu preset personalizado se guarda automáticamente al editar',
              'Confirmación al cambiar de preset si tienes uno personalizado',
              'Renombrar tu preset personal desde el chip activo',
              'Ajuste manual del gasto real por categoría desde modo edit',
              'Botón "Ajustar %" reubicado junto a los buckets',
            ]}
          />
          <VersionRow
            version="0.2.2"
            date="25 may 2026"
            notes={[
              'Gráfica de proyección muestra deuda real (no estimación original)',
              'Aporte mensual derivado del disponible real del presupuesto',
              'Card "Saldo actual" colapsable con desglose por cuenta',
              'Meta de deuda se muestra primero si el balance general es negativo',
            ]}
          />
          <VersionRow
            version="0.2.1"
            date="25 may 2026"
            notes={[
              'Edición y eliminación de metas desde el ícono de lápiz',
              'Re-enlace de cuentas en cualquier momento',
            ]}
          />
          <VersionRow
            version="0.2.0"
            date="25 may 2026"
            notes={[
              'Metas enlazables a múltiples cuentas (cajitas, apartados, CETES)',
              'Proyección muestra saldo real de tus cuentas, no estimación',
              'Desglose: ingreso → fijos → suscripciones → variables → disponible',
              'Gráfica de proyección interactiva con tooltip',
              'Marcar gastos fijos como pagados del mes',
              'Suscripciones registradas alimentan la línea del presupuesto',
              'Chip "vas adelantado/atrasado" basado en pagos reales',
            ]}
          />
          <VersionRow
            version="0.1.0"
            date="23 may 2026"
            notes={[
              'Lanzamiento inicial del PWA',
              'Auth con magic link (Supabase)',
              'Vistas: Resumen, Cuentas, Movimientos, Plan, Préstamos, Perfil',
              'Ciclo catorcenal y proyección de deuda',
              'Score financiero 1-10',
              'Exportación de datos en JSON',
              'Richeto y misiones diarias',
            ]}
          />
        </Card>
      </div>

      {/* Footer */}
      <div className="mt-6 flex flex-col items-center gap-1 px-4">
        <div className="flex items-center gap-1.5 text-[11px] text-text-tertiary">
          <IconHeart size={11} className="text-debt" />
          <span>Hecho en México</span>
        </div>
        <p className="font-mono text-[10px] text-text-tertiary">
          Fortnight v{VERSION} · SemVer · Keep a Changelog
        </p>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Primitives                                                           */
/* ------------------------------------------------------------------ */

function SectionHeader({ children, icon: Icon }: { children: React.ReactNode; icon: typeof IconSparkles }) {
  return (
    <div className="flex items-center gap-2 px-4 pb-2 pt-5">
      <Icon size={13} className="text-text-tertiary" />
      <h2 className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-text-tertiary">
        {children}
      </h2>
    </div>
  )
}

function PrivacyRow({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={
          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold ' +
          (ok ? 'bg-asset-soft text-asset-deep' : 'bg-debt-soft text-debt-deep')
        }
      >
        {ok ? '✓' : '✗'}
      </span>
      <span className="text-[13px] text-text">{label}</span>
    </div>
  )
}

interface VersionRowProps {
  version: string
  date: string
  current?: boolean
  notes: string[]
}

function VersionRow({ version, date, current, notes }: VersionRowProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="font-mono text-sm font-extrabold text-text">v{version}</span>
        {current && (
          <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-extrabold text-primary">
            actual
          </span>
        )}
        <span className="ml-auto text-[11px] text-text-tertiary">{date}</span>
      </div>
      <ul className="flex flex-col gap-1">
        {notes.map((note) => (
          <li key={note} className="flex items-start gap-2 text-[12px] text-text-secondary">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-text-tertiary" />
            {note}
          </li>
        ))}
      </ul>
    </div>
  )
}
