import { Faq, Fair, Fans, FinalCta, Footer, Hero, Judges, Nav, Problem, Story, Versions } from "./components/Site";

export default function Home() {
  return (
    <main>
      <Nav />
      <Hero />
      <Problem />
      <Story />
      <Fair />
      <Fans />
      <Versions />
      <Judges />
      <Faq />
      <FinalCta />
      <Footer />
    </main>
  );
}
