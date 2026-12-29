import { useEffect, useRef, useState } from 'react';
import './index.css';
import AbMe from './AbMe';
import MyProjects from './MyProjects';
import WorkExperience from './WorkExperience';
import MyFooter from './MyFooter';
import ContactMe from './ContactMe';

function App() {
  const aboutRef = useRef(null);
  const projectsRef = useRef(null);
  const workRef = useRef(null);
  const [isContactOpen, setIsContactOpen] = useState(false);
  const [resume, setResume] = useState(null);

  useEffect(() => {
    fetch('/data/resume.json')
      .then((response) => {
        if (!response.ok) throw new Error('Failed to load resume: ' + response.status);
        return response.json();
      })
      .then((data) => {
        const record = Array.isArray(data) ? data[0] : data;
        const resumeFile = record?.resume ?? record;
        if (!resumeFile || typeof resumeFile.url !== 'string') {
          throw new Error('Resume data did not include a file URL');
        }
        setResume(resumeFile);
      })
      .catch((error) => console.error(error));
  }, []);

  const scrollTo = (ref) => {
    ref.current?.scrollIntoView({
      behavior: 'smooth'
    });
  };

  return (
    <>
      <div className='top-bar-container'>
        <div className='top-bar-title'>
          <h1>Michael Roddy's Portfolio</h1>
        </div>

        <div className='nav-divider'></div>

        <div className='go-to-link'>
          <button onClick={() => scrollTo(aboutRef)}>About Me</button>
          <span className='divider'>|</span>
          <button onClick={() => scrollTo(projectsRef)}>My Projects</button>
          <span className='divider'>|</span>
          <button onClick={() => scrollTo(workRef)}>Work Experience</button>
        </div>

        <div className='nav-divider'></div>

        <div className='top-bar-actions'>
          {resume && (
            <a href={resume.url} download={resume.name || 'resume.pdf'} className='link'>My Resume</a>
          )}
          <a href='#contact' onClick={(e) => {
            e.preventDefault();
            setIsContactOpen(true);
          }} className='link'>Contact Me</a>
        </div>
      </div>

      <div ref={aboutRef} className='subsection'>
        <AbMe />
      </div>

      <div ref={projectsRef} className='subsection'>
        <MyProjects />
      </div>

      <div ref={workRef} className='subsection'>
        <WorkExperience />
      </div>

      <div className='footer'>
        <MyFooter />
      </div>

      <ContactMe isOpen={isContactOpen} onClose={() => setIsContactOpen(false)} />
    </>
  );
}

export default App;


