const paths = {
  speak: 'M4 10v4h4l5 4V6L8 10H4zM16.5 8.5a5 5 0 010 7M19.5 6a9 9 0 010 12',
  care: 'M12 20s-8-4.7-8-10.5A4.5 4.5 0 0112 6.700a4.500 4.500 0 018 2.800C20 15.300 12 20 12 20z',
  record: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 9a3 3 0 100 6 3 3 0 000-6z',
  guide: 'M5 4h10a4 4 0 014 4v12H9a4 4 0 01-4-4V4zM9 9h6M9 13h6',
}

export default function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="gv-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
